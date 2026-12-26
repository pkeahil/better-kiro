"""WebSocket stream of session events, for the browser.

One connection carries the events of every session the page subscribes to, so
a page with several open tabs needs only one connection. Every message is a
JSON object whose ``op`` field says what it is. Events carry the id of the
session they belong to, because all sessions share the connection.

The page sends:

    subscribe    {"op", "session", "after", "epoch"}
                 Start receiving a session's events. The server loads the
                 session from Kiro first if it isn't loaded. ``after`` is the
                 id of the last event the page already has (0 for none), and
                 ``epoch`` is the epoch the page saw with them (null for none).
                 Subscribing again to a session replaces the first
                 subscription, which is how a page resumes after reconnecting.
    unsubscribe  {"op", "session"}

The server sends:

    hello        {"op", "version", "heartbeatMs"}  Once, when connected.
    heartbeat    {"op"}  Every ``heartbeatMs``, so the page can tell a dead
                 connection from a quiet one. Browsers can't see WebSocket
                 pings, so this is a normal message.
    subscribed   {"op", "session", "epoch", "fromStart"}  The answer to
                 subscribe. If ``fromStart`` is true, the page's saved events
                 can't be continued (its epoch is out of date, or it had
                 none), so it must discard them. The events that follow then
                 start from the first one.
    event        {"op", "session", "id", "type", "data"}  One stored event.
    caught_up    {"op", "session"}  The events the page missed have all been
                 sent. Whatever follows happens live.
    error        {"op", "session"?, "code", "message"}

Event ids belong to a session, not to the connection. A connection is only a
pipe: the event logs live in the session objects and outlive it. This is why
resuming needs no separate message. Subscribing with the last id and epoch the
page has is a resume.

The idea follows Discord's gateway: one connection, heartbeats, a sequence
number and a session id to resume with, and a way to say that a resume isn't
possible.
"""

from __future__ import annotations

import asyncio
import json
import logging
from typing import Any

from fastapi import WebSocket, WebSocketDisconnect

from .acp import AcpConnectionClosed, AcpError
from .sessions import SessionManager, SessionNotFound

log = logging.getLogger(__name__)

JSON = dict[str, Any]

PROTOCOL_VERSION = 1
HEARTBEAT_SECONDS = 25

# The page only ever sends short subscribe and unsubscribe messages. A limit
# stops a broken or hostile client from making the server parse huge messages.
MAX_MESSAGE_BYTES = 8192
MAX_SUBSCRIPTIONS = 100

# Messages waiting to be sent to the page. When it is full, whatever produces
# messages waits, so a slow page slows down only its own stream.
OUTGOING_QUEUE_SIZE = 1000

CLOSE_MESSAGE_TOO_BIG = 1009


class GatewayConnection:
    """One connected page. Create it with the accepted-or-not WebSocket and
    call ``run``, which returns when the page disconnects."""

    def __init__(self, websocket: WebSocket, manager: SessionManager) -> None:
        self._ws = websocket
        self._manager = manager
        self._outgoing: asyncio.Queue[JSON] = asyncio.Queue(OUTGOING_QUEUE_SIZE)
        self._subscriptions: dict[str, asyncio.Task[None]] = {}

    async def run(self) -> None:
        await self._ws.accept()
        self._outgoing.put_nowait({
            "op": "hello",
            "version": PROTOCOL_VERSION,
            "heartbeatMs": HEARTBEAT_SECONDS * 1000,
        })

        loops = {
            asyncio.create_task(self._read_loop(), name="gateway-reader"),
            asyncio.create_task(self._write_loop(), name="gateway-writer"),
            asyncio.create_task(self._heartbeat_loop(), name="gateway-heartbeat"),
        }
        try:
            # Any of the three ending means the connection is over.
            done, _ = await asyncio.wait(loops, return_when=asyncio.FIRST_COMPLETED)
            for task in done:
                error = task.exception()
                if isinstance(error, (WebSocketDisconnect, RuntimeError)):
                    log.debug("gateway connection ended: %r", error)
                elif error:
                    log.error("gateway task failed", exc_info=error)
        finally:
            everything = [*loops, *self._subscriptions.values()]
            for task in everything:
                task.cancel()
            await asyncio.gather(*everything, return_exceptions=True)
            self._subscriptions.clear()

    # ---- messages from the page ------------------------------------------

    async def _read_loop(self) -> None:
        while True:
            text = await self._ws.receive_text()

            if len(text.encode()) > MAX_MESSAGE_BYTES:
                await self._ws.close(code=CLOSE_MESSAGE_TOO_BIG)
                return

            try:
                message = json.loads(text)
            except json.JSONDecodeError:
                await self._error(None, "invalid_json", "Messages must be JSON.")
                continue

            if not isinstance(message, dict):
                await self._error(None, "invalid_message", "Messages must be JSON objects.")
                continue

            await self._handle(message)

    async def _handle(self, message: JSON) -> None:
        op = message.get("op")

        if op == "subscribe":
            await self._subscribe(message)
        elif op == "unsubscribe":
            await self._unsubscribe(message)
        else:
            await self._error(None, "unknown_op", f"Unknown op: {op!r}")

    async def _subscribe(self, message: JSON) -> None:
        session_id = message.get("session")
        after = message.get("after", 0)
        epoch = message.get("epoch")

        valid = (
            isinstance(session_id, str) and session_id
            and isinstance(after, int) and not isinstance(after, bool) and after >= 0
            and (epoch is None or isinstance(epoch, str))
        )
        if not valid:
            await self._error(
                session_id if isinstance(session_id, str) else None,
                "invalid_subscribe",
                'subscribe needs "session" (text), "after" (a number, 0 or more) and "epoch" (text or null).',
            )
            return

        if session_id not in self._subscriptions and len(self._subscriptions) >= MAX_SUBSCRIPTIONS:
            await self._error(session_id, "too_many_subscriptions", f"At most {MAX_SUBSCRIPTIONS} sessions at once.")
            return

        # Replace an existing subscription, and wait for it to stop first, so
        # the old stream can't send events after the new one has started.
        await self._stop(session_id)

        task = asyncio.create_task(
            self._stream(session_id, after, epoch),
            name=f"gateway-{session_id}",
        )
        self._subscriptions[session_id] = task
        task.add_done_callback(lambda done: self._forget(session_id, done))

    async def _unsubscribe(self, message: JSON) -> None:
        session_id = message.get("session")
        if isinstance(session_id, str):
            await self._stop(session_id)

    async def _stop(self, session_id: str) -> None:
        task = self._subscriptions.pop(session_id, None)
        if task:
            task.cancel()
            await asyncio.gather(task, return_exceptions=True)

    def _forget(self, session_id: str, task: asyncio.Task[None]) -> None:
        """Remove a finished subscription, unless it was already replaced."""
        if self._subscriptions.get(session_id) is task:
            del self._subscriptions[session_id]

    # ---- one session's stream --------------------------------------------

    async def _stream(self, session_id: str, after: int, epoch: str | None) -> None:
        try:
            session = await self._manager.open_session(session_id)
        except SessionNotFound:
            await self._error(session_id, "session_not_found", "Kiro has no session with this id.")
            return
        except (AcpError, AcpConnectionClosed) as exc:
            await self._error(session_id, "open_failed", f"Kiro could not load the session: {exc}")
            return

        # The page's events can be continued only if they come from this copy
        # of the session, and it hasn't seen more than the log now holds.
        resumable = epoch == session.epoch and after <= session.last_id
        await self._put({
            "op": "subscribed",
            "session": session_id,
            "epoch": session.epoch,
            "fromStart": not resumable,
        })

        async for event in session.subscribe(after if resumable else 0):
            if event.type == "caught_up":
                await self._put({"op": "caught_up", "session": session_id})
            else:
                await self._put({
                    "op": "event",
                    "session": session_id,
                    "id": event.id,
                    "type": event.type,
                    "data": event.data,
                })

    # ---- messages to the page --------------------------------------------

    async def _put(self, message: JSON) -> None:
        await self._outgoing.put(message)

    async def _error(self, session_id: str | None, code: str, text: str) -> None:
        message: JSON = {"op": "error", "code": code, "message": text}
        if session_id:
            message["session"] = session_id
        await self._put(message)

    async def _write_loop(self) -> None:
        """The only place that writes to the socket, so messages from
        different sessions can't be interleaved."""
        while True:
            await self._ws.send_json(await self._outgoing.get())

    async def _heartbeat_loop(self) -> None:
        while True:
            await asyncio.sleep(HEARTBEAT_SECONDS)
            await self._put({"op": "heartbeat"})
