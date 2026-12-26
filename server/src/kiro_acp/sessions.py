"""Per-session state, built on top of AcpClient. This module has no HTTP code.

Each session keeps a log of the events that happened in it, such as messages,
tool calls and permission requests. Every event gets an id that increases by
one (1, 2, 3, ...). A frontend that loses its connection can reconnect and ask
for all events after the last event id it saw, so it misses nothing.
Frontends that stay connected receive new events as they happen.

Event types (``Event.type``):

* ``user_message``         {"text"}
* ``turn_start``           {}
* ``update``               the raw ACP ``session/update`` params["update"]
* ``permission_request``   {"permissionId", "toolCall", "options"}
* ``permission_resolved``  {"permissionId", "outcome", "reason"}
* ``turn_end``             {"stopReason"}
* ``error``                {"code", "message"}
* ``caught_up``            {}. Not stored. A subscriber receives it once, right
                           after the stored events it missed, and everything
                           after it is live. Its id is that of the last stored
                           event, so it never changes where a resume starts.

Sessions are stored by Kiro, not by this server. ``list_sessions`` asks Kiro
for them, and ``open_session`` resumes one. While a session is resumed, Kiro
replays its history as ``update`` events, so a frontend shows an old
conversation the same way as a live one. Replayed user messages arrive as
``user_message_chunk`` updates, not as ``user_message`` events.
"""

from __future__ import annotations

import asyncio
import logging
import uuid
from collections import deque
from collections.abc import AsyncIterator
from dataclasses import dataclass, field
from typing import Any

from .acp import JSON, AcpClient, AcpConnectionClosed, AcpError

log = logging.getLogger(__name__)

MAX_EVENTS_PER_SESSION = 10_000
CANCELLED: JSON = {"outcome": "cancelled"}


class SessionNotFound(Exception):
    pass


class PermissionNotFound(Exception):
    pass


class SessionBusy(Exception):
    """Raised when a prompt is sent while the previous one is still running."""


@dataclass(frozen=True)
class Event:
    id: int
    type: str
    data: JSON


@dataclass(frozen=True)
class SessionSummary:
    """A session as listed by Kiro. It may or may not be open here."""

    id: str
    cwd: str
    title: str | None
    updated_at: str | None  # ISO 8601 timestamp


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
    # Identifies this copy of the session in this server's memory. Event ids
    # start again at 1 whenever a session is loaded, so a client that kept an
    # old copy of the events can tell from a changed epoch that they are stale.
    epoch: str = field(default_factory=lambda: uuid.uuid4().hex)
    _events: deque[Event] = field(
        default_factory=lambda: deque(maxlen=MAX_EVENTS_PER_SESSION)
    )
    _subscribers: set[asyncio.Queue[Event]] = field(default_factory=set)
    _last_id: int = 0

    @property
    def last_id(self) -> int:
        """Id of the newest event, or 0 if there are none yet."""
        return self._last_id

    def emit(self, type: str, data: JSON) -> Event:
        self._last_id += 1

        event = Event(self._last_id, type, data)
        self._events.append(event)

        for queue in self._subscribers:
            queue.put_nowait(event)

        return event

    async def subscribe(self, last_seen_id: int = 0) -> AsyncIterator[Event]:
        """Stream this session's events to one subscriber.

        First yield the stored events whose id is greater than
        ``last_seen_id``. These are the events the subscriber missed. Then
        yield a ``caught_up`` marker, so the subscriber knows the replay is
        over. After that, yield each new event as it happens, until the caller
        stops iterating.

        Only the most recent MAX_EVENTS_PER_SESSION events are stored. If
        ``last_seen_id`` is older than the oldest stored event, the events in
        between are lost and the stream starts at the oldest stored event.
        """
        backlog = [event for event in self._events if event.id > last_seen_id]
        queue: asyncio.Queue[Event] = asyncio.Queue()
        self._subscribers.add(queue)

        try:
            for event in backlog:
                yield event  # send the backlog to each subscriber (replay)

            marker_id = backlog[-1].id if backlog else last_seen_id
            yield Event(marker_id, "caught_up", {})

            while True:
                yield await queue.get()  # keep open for new events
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
        self._sessions[session.id] = session
        return session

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
            await self._client.load_session(session_id, summary.cwd)
        except BaseException:
            del self._sessions[session_id]
            raise

        return session

    def send_prompt(self, session_id: str, text: str) -> None:
        """Send a prompt to the agent without waiting for the reply.

        The reply, tool calls and the end of the turn arrive later as events.
        Raises SessionBusy if the previous prompt has not finished.
        """
        session = self.get_session(session_id)
        if session.turn and not session.turn.done():
            raise SessionBusy(session_id)

        session.emit("user_message", {"text": text})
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
        session.emit("turn_start", {})

        try:
            result = await self._client.prompt(
                session.id,
                [{"type": "text", "text": text}]
            )
            session.emit("turn_end", {"stopReason": result["stopReason"]})

        except AcpError as exc:
            session.emit("error", {"code": exc.code, "message": exc.message})

        except AcpConnectionClosed as exc:
            session.emit("error", {"code": -1, "message": str(exc)})

    # ---- messages from the agent -----------------------------------------

    def _on_notification(self, method: str, params: JSON) -> None:
        if method != "session/update":
            return  # Kiro-specific notifications (_kiro/...) are not used yet.

        session = self._sessions.get(params.get("sessionId", ""))
        if session is None:
            # Kiro sends some updates before it replies to session/new, so this
            # session has not been registered yet. Those updates are dropped.
            log.debug("update for unknown session %s", params.get("sessionId"))
            return

        session.emit("update", params["update"])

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

        session.emit("permission_request", {
            "permissionId": permission_id,
            "toolCall": params.get("toolCall"),
            "options": params.get("options", []),
        })

        try:
            answer = await future
        finally:
            del self._permissions[permission_id]

        session.emit("permission_resolved", {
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
