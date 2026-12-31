"""Per-session state, built on top of AcpClient. This module has no HTTP code.

Each session keeps its conversation, built from the events that happen in it:
the messages, tool calls and permission requests, and whether the agent is
busy. See conversation.py for what a conversation holds. Frontends don't see
the raw events. A frontend that subscribes to a session first receives the
whole conversation as it is, and then the changes made to it as they happen.

The events that build the conversation are of these types:

* ``user_message``         {"text"}
* ``turn_start``           {}
* ``update``               the raw ACP ``session/update`` params["update"]
* ``permission_request``   {"permissionId", "toolCall", "options", "toolName",
                            "command"}
* ``permission_resolved``  {"permissionId", "outcome", "reason"}
* ``turn_end``             {"stopReason"}
* ``error``                {"code", "message"}

Sessions are stored by Kiro, not by this server. ``list_sessions`` asks Kiro
for them, and ``open_session`` resumes one. While a session is resumed, Kiro
replays its history as ``update`` events, which build the conversation the
same way live events do. Replayed user messages arrive as
``user_message_chunk`` updates, not as ``user_message`` events.
"""

from __future__ import annotations

import asyncio
import logging
import uuid
from collections.abc import AsyncIterator
from dataclasses import dataclass, field
from typing import Any

from .acp import JSON, AcpClient, AcpConnectionClosed, AcpError
from . import snapshots
from .conversation import Conversation

log = logging.getLogger(__name__)

CANCELLED: JSON = {"outcome": "cancelled"}

# Command lists kept for sessions that aren't registered yet. Only the newest
# few are kept, in case Kiro sends lists for sessions that are never opened.
MAX_EARLY_COMMAND_LISTS = 20


class SessionNotFound(Exception):
    pass


class PermissionNotFound(Exception):
    pass


class SessionBusy(Exception):
    """Raised when a prompt is sent while the previous one is still running."""


class InvalidSetting(ValueError):
    """Raised when a setting, or the value for it, is not one the session
    offers."""


@dataclass(frozen=True)
class Snapshot:
    """The conversation as it is now, with only its newest items."""

    json: str  # JSON text, made when the snapshot was taken so it can't change


@dataclass(frozen=True)
class Changes:
    """What changed in the conversation. See conversation.py for the kinds."""

    changes: list[JSON]


@dataclass(frozen=True)
class SessionSummary:
    """A session as listed by Kiro. It may or may not be open here."""

    id: str
    cwd: str
    title: str | None
    updated_at: str | None  # ISO 8601 timestamp
    created_at: str | None = None  # ISO 8601 timestamp, in Kiro's _meta


@dataclass(frozen=True)
class PermissionAnswer:
    outcome: JSON  # the ACP outcome, e.g. {"outcome": "selected", ...}
    reason: str | None = None  # the user's reason for declining, if any


@dataclass
class PendingPermission:
    session_id: str
    future: asyncio.Future[PermissionAnswer]


@dataclass
class Session:
    id: str
    cwd: str
    turn: asyncio.Task[None] | None = None
    conversation: Conversation = field(
        default_factory=lambda: Conversation(read_snapshot=snapshots.read_original)
    )
    _subscribers: set[asyncio.Queue[Changes]] = field(default_factory=set)

    def apply(self, event_type: str, data: JSON) -> None:
        """Add an event to the conversation, and tell the subscribers what
        changed."""
        changes = self.conversation.apply(event_type, data)
        if not changes:
            return

        message = Changes(changes)
        for queue in self._subscribers:
            queue.put_nowait(message)

    async def subscribe(self) -> AsyncIterator[Snapshot | Changes]:
        """Follow this session, for one subscriber.

        First yield a ``Snapshot`` of the conversation (with its newest items).
        Then yield ``Changes`` as they happen, until the caller stops
        iterating.

        A subscriber that connects later, or again after losing its
        connection, simply gets a new snapshot, so nothing needs to be
        remembered between connections.
        """
        # Nothing awaits between registering the queue and taking the
        # snapshot, so no change can fall between them: any change made after
        # the snapshot is in the queue.
        queue: asyncio.Queue[Changes] = asyncio.Queue()
        self._subscribers.add(queue)

        try:
            yield Snapshot(self.conversation.snapshot_json())

            while True:
                yield await queue.get()
        finally:
            self._subscribers.discard(queue)


class SessionManager:
    def __init__(self, command: list[str] | None = None) -> None:
        self._client = AcpClient(
            command,
            on_notification=self._on_notification,
            on_request=self._on_agent_request,
        )
        self._sessions: dict[str, Session] = {}  # sessions open here
        self._summaries: dict[str, SessionSummary] = {}  # last listing
        self._opening: dict[str, asyncio.Task[Session]] = {}
        self._permissions: dict[str, PendingPermission] = {}
        self._early_commands: dict[str, JSON] = {}  # see _on_notification

    # ---- lifecycle -------------------------------------------------------

    async def start(self) -> None:
        await self._client.start()
        await self._client.initialize()

    async def close(self) -> None:
        for session in self._sessions.values():
            self._cancel_permissions(session.id)
            if session.turn:
                session.turn.cancel()

        await self._client.close()

    # ---- commands from the API layer -------------------------------------

    async def create_session(self, cwd: str) -> Session:
        result = await self._client.new_session(cwd)
        session = Session(id=result["sessionId"], cwd=cwd)
        self._register(session)
        session.apply("session_config", {"configOptions": result.get("configOptions")})
        return session

    def _register(self, session: Session) -> None:
        self._sessions[session.id] = session
        # Kiro sends a new session's command list before it replies to
        # session/new. It was kept for this moment, see _on_notification.
        early = self._early_commands.pop(session.id, None)
        if early is not None:
            session.apply("update", early)

    async def usage(self) -> JSON:
        """The account's plan and credits, from Kiro (what /usage shows in
        Kiro CLI). A Kiro extension, so its shape may change."""
        return await self._client.request("_kiro/account/getUsage", {})

    def get_session(self, session_id: str) -> Session:
        try:
            return self._sessions[session_id]
        except KeyError:
            raise SessionNotFound(session_id) from None

    async def list_sessions(self) -> list[SessionSummary]:
        """Return every session Kiro has stored, newest first."""
        summaries: list[SessionSummary] = []
        cursor: str | None = None

        while True:
            page = await self._client.list_sessions(cursor)

            for item in page.get("sessions", []):
                summaries.append(SessionSummary(
                    id=item["sessionId"],
                    cwd=item["cwd"],
                    title=item.get("title"),
                    updated_at=item.get("updatedAt"),
                    created_at=((item.get("_meta") or {}).get("kiro") or {}).get("createdAt"),
                ))

            cursor = page.get("nextCursor")
            if not cursor:
                break

        self._summaries = {summary.id: summary for summary in summaries}
        summaries.sort(key=lambda s: s.updated_at or "", reverse=True)
        return summaries

    async def open_session(self, session_id: str) -> Session:
        """Make a stored session available here, resuming it if needed.

        Opening a session that is already open does nothing. If two requests
        open the same session at once, both wait for the same resume.
        Raises SessionNotFound if Kiro has no session with this id.
        """
        # Check for a resume in progress first: _resume registers the session
        # before its history has finished loading.
        opening = self._opening.get(session_id)
        if opening is None and session_id in self._sessions:
            return self._sessions[session_id]

        if opening is None:
            opening = asyncio.create_task(self._resume(session_id))
            self._opening[session_id] = opening
            opening.add_done_callback(
                lambda _: self._opening.pop(session_id, None)
            )

        # shield: if the HTTP request is cancelled, the resume still finishes,
        # so Kiro and this server agree on which sessions are open.
        return await asyncio.shield(opening)

    async def _resume(self, session_id: str) -> Session:
        summary = self._summaries.get(session_id)
        if summary is None:
            await self.list_sessions()
            summary = self._summaries.get(session_id)
        if summary is None:
            raise SessionNotFound(session_id)

        # Register the session before resuming it. Kiro replays the history
        # while session/load is running, and _on_notification drops updates
        # for sessions it doesn't know.
        session = Session(id=session_id, cwd=summary.cwd)
        self._sessions[session_id] = session

        try:
            result = await self._client.load_session(session_id, summary.cwd)
        except BaseException:
            del self._sessions[session_id]
            raise

        session.apply("session_config", {"configOptions": (result or {}).get("configOptions")})
        return session

    async def set_config_option(self, session_id: str, option_id: str, value: str) -> list[JSON]:
        """Change one of the session's settings (its model, agent or effort).
        Returns the settings as they are now.

        The session's subscribers get the new settings too, from Kiro's
        reply. Raises SessionBusy while a turn is running, since Kiro's
        behavior for a change in the middle of one isn't known, and
        InvalidSetting if the session doesn't offer that setting or value.
        """
        session = await self.open_session(session_id)
        if session.turn and not session.turn.done():
            raise SessionBusy(session_id)

        option = session.conversation.option(option_id)
        if option is None:
            raise InvalidSetting(f"this session has no setting {option_id!r}")
        if value not in [choice["value"] for choice in option["options"]]:
            raise InvalidSetting(f"{value!r} is not a choice for {option['name']}")

        result = await self._client.set_config_option(session_id, option_id, value)
        session.apply("session_config", {"configOptions": (result or {}).get("configOptions")})
        return session.conversation.config_options

    async def send_prompt(self, session_id: str, text: str) -> None:
        """Send a prompt to the agent without waiting for the reply.

        The reply, tool calls and the end of the turn arrive later as events.
        Raises SessionBusy if the previous prompt has not finished.

        If the session is still loading its history from Kiro, this waits for
        that to finish first. A prompt sent in the middle of the replay would
        mix the new messages into the old ones. A session that isn't loaded at
        all, for example after the server restarted, is loaded first.
        """
        session = await self.open_session(session_id)
        if session.turn and not session.turn.done():
            raise SessionBusy(session_id)

        session.apply("user_message", {"text": text})
        session.turn = asyncio.create_task(
            self._run_turn(session, text),
            name=f"turn-{session.id}"
        )

    async def cancel(self, session_id: str) -> None:
        """Ask the agent to stop the current turn.

        Any permission requests still waiting for an answer are resolved as
        cancelled.
        """
        session = self.get_session(session_id)
        self._cancel_permissions(session.id)

        await self._client.cancel(session.id)

    def resolve_permission(
        self,
        permission_id: str,
        option_id: str | None,
        reason: str | None = None
    ) -> None:
        """Answer a pending permission request.

        ``option_id`` is one of the option ids from the ``permission_request``
        event. Pass None to cancel the request instead.

        ``reason`` is the user's explanation when declining. Kiro passes it to
        the agent with the decline ("The user rejected this tool call:
        <reason>"). It is meant for a reject option; empty text is ignored.
        """
        try:
            pending = self._permissions[permission_id]
        except KeyError:
            raise PermissionNotFound(permission_id) from None

        if option_id is None:
            outcome = CANCELLED
        else:
            outcome = {"outcome": "selected", "optionId": option_id}

        if not pending.future.done():
            pending.future.set_result(
                PermissionAnswer(outcome, (reason or "").strip() or None)
            )

    # ---- turns -----------------------------------------------------------

    async def _run_turn(self, session: Session, text: str) -> None:
        session.apply("turn_start", {})

        try:
            result = await self._client.prompt(
                session.id,
                [{"type": "text", "text": text}]
            )
            session.apply("turn_end", {"stopReason": result["stopReason"]})

        except AcpError as exc:
            session.apply("error", {"code": exc.code, "message": exc.message})

        except AcpConnectionClosed as exc:
            session.apply("error", {"code": -1, "message": str(exc)})

    # ---- messages from the agent -----------------------------------------

    def _on_notification(self, method: str, params: JSON) -> None:
        if method != "session/update":
            return  # Kiro-specific notifications (_kiro/...) are not used yet.

        session_id = params.get("sessionId", "")
        session = self._sessions.get(session_id)
        if session is None:
            # Kiro sends some updates before it replies to session/new, so this
            # session has not been registered yet. Most of them only describe
            # Kiro's own state and are dropped. The command list is kept, so
            # the session has it from the start.
            update = params.get("update") or {}
            if update.get("sessionUpdate") == "available_commands_update":
                self._early_commands[session_id] = update
                while len(self._early_commands) > MAX_EARLY_COMMAND_LISTS:
                    self._early_commands.pop(next(iter(self._early_commands)))
            else:
                log.debug("update for unknown session %s", session_id)
            return

        session.apply("update", params["update"])

    async def _on_agent_request(self, method: str, params: JSON) -> Any:
        if method != "session/request_permission":
            raise AcpError(-32601, "Method not found")

        return await self._ask_permission(params)

    async def _ask_permission(self, params: JSON) -> JSON:
        session = self._sessions.get(params.get("sessionId", ""))
        if session is None:
            return {"outcome": CANCELLED}

        permission_id = uuid.uuid4().hex
        future: asyncio.Future[PermissionAnswer] = (
            asyncio
            .get_running_loop()
            .create_future()
        )
        self._permissions[permission_id] = (
            PendingPermission(session.id, future)
        )

        # Kiro says which tool it wants to use, and what it is about to run.
        kiro = (params.get("_meta") or {}).get("kiro") or {}
        session.apply("permission_request", {
            "permissionId": permission_id,
            "toolCall": params.get("toolCall"),
            "options": params.get("options", []),
            "toolName": kiro.get("toolId"),
            "command": kiro.get("command"),
            # Who asks: the session, and the sub-agent if one does.
            "requester": kiro.get("requester"),
        })

        try:
            answer = await future
        finally:
            del self._permissions[permission_id]

        session.apply("permission_resolved", {
            "permissionId": permission_id,
            "outcome": answer.outcome,
            "reason": answer.reason,
        })

        reply: JSON = {"outcome": answer.outcome}
        if answer.reason:
            # Not in Kiro's docs, but it is what Kiro CLI sends: the agent then
            # gets "The user rejected this tool call: <reason>". The documented
            # alternative, _session/steer, arrives as a separate message that
            # isn't tied to the declined call.
            reply["_meta"] = {"kiro": {"rejectionReason": answer.reason}}
        return reply

    def _cancel_permissions(self, session_id: str) -> None:
        for pending in self._permissions.values():
            if pending.session_id == session_id and not pending.future.done():
                pending.future.set_result(PermissionAnswer(CANCELLED))
