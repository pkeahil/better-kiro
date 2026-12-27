"""WebSocket stream of conversations, for the browser.

One connection carries every session the page subscribes to, so a page with
several open tabs needs only one connection. Every message is a JSON object
whose ``op`` field says what it is. Messages about a session carry its id,
because all sessions share the connection.

The page sends:

    subscribe    {"op", "session"}
                 Follow a session. The server loads it from Kiro first if it
                 isn't loaded. Subscribing again to a session starts over with
                 a new snapshot, which is how a page catches up after
                 reconnecting.
    unsubscribe  {"op", "session"}

The server sends:

    hello        {"op", "version", "heartbeatMs"}  Once, when connected.
    heartbeat    {"op"}  Every ``heartbeatMs``, so the page can tell a dead
                 connection from a quiet one. Browsers can't see WebSocket
                 pings, so this is a normal message.
    snapshot     {"op", "session", "conversation"}  The conversation as it is
                 now: {"start", "items", "permissions", "busy"}, with only the
                 newest items. ``start`` is the position of the first one.
                 Older items are fetched over HTTP, with GET
                 /sessions/{id}/items. It answers subscribe, and the page
                 replaces what it has for the session with it.
    changes      {"op", "session", "changes"}  What changed since the last
                 message about the session. The kinds of change are listed in
                 conversation.py.
    error        {"op", "session"?, "code", "message"}

The server builds the conversation, so a frontend only shows it and applies
the changes. There are no event ids and nothing to resume: the connection is
only a pipe, and a page that has lost it subscribes again and gets a snapshot.

The idea follows Discord's gateway: one connection, heartbeats, and a way to
send the full state again when a resume isn't worth it.
"""

from __future__ import annotations

import asyncio
import json
import logging
from typing import Any

from fastapi import WebSocket, WebSocketDisconnect

from .acp import AcpConnectionClosed, AcpError
from .sessions import SessionManager, SessionNotFound, Snapshot

log = logging.getLogger(__name__)

JSON = dict[str, Any]

PROTOCOL_VERSION = 2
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
    """One connected page. Create it with the WebSocket and call ``run``,
    which returns when the page disconnects."""

    def __init__(self, websocket: WebSocket, manager: SessionManager) -> None:
        self._ws = websocket
        self._manager = manager
        # Messages are objects, or text that is already JSON (snapshots).
        self._outgoing: asyncio.Queue[JSON | str] = asyncio.Queue(OUTGOING_QUEUE_SIZE)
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
        session_id = message.get("session")

        if op not in ("subscribe", "unsubscribe"):
            await self._error(None, "unknown_op", f"Unknown op: {op!r}")
        elif not isinstance(session_id, str) or not session_id:
            await self._error(None, "invalid_message", f'{op} needs a "session" (text).')
        elif op == "subscribe":
            await self._subscribe(session_id)
        else:
            await self._stop(session_id)

    async def _subscribe(self, session_id: str) -> None:
        if session_id not in self._subscriptions and len(self._subscriptions) >= MAX_SUBSCRIPTIONS:
            await self._error(session_id, "too_many_subscriptions", f"At most {MAX_SUBSCRIPTIONS} sessions at once.")
            return

        # Replace an existing subscription, and wait for it to stop first, so
        # the old stream can't send changes after the new snapshot.
        await self._stop(session_id)

        task = asyncio.create_task(self._stream(session_id), name=f"gateway-{session_id}")
        self._subscriptions[session_id] = task
        task.add_done_callback(lambda done: self._forget(session_id, done))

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

    async def _stream(self, session_id: str) -> None:
        try:
            session = await self._manager.open_session(session_id)
        except SessionNotFound:
            await self._error(session_id, "session_not_found", "Kiro has no session with this id.")
            return
        except (AcpError, AcpConnectionClosed) as exc:
            await self._error(session_id, "open_failed", f"Kiro could not load the session: {exc}")
            return

        async for message in session.subscribe():
            if isinstance(message, Snapshot):
                # The conversation is already JSON text. It goes into the
                # message as it is, instead of being converted twice.
                await self._put(
                    '{"op": "snapshot", "session": %s, "conversation": %s}'
                    % (json.dumps(session_id), message.json)
                )
            else:
                await self._put({
                    "op": "changes",
                    "session": session_id,
                    "changes": message.changes,
                })

    # ---- messages to the page --------------------------------------------

    async def _put(self, message: JSON | str) -> None:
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
            message = await self._outgoing.get()
            if isinstance(message, str):
                await self._ws.send_text(message)
            else:
                await self._ws.send_json(message)

    async def _heartbeat_loop(self) -> None:
        while True:
            await asyncio.sleep(HEARTBEAT_SECONDS)
            await self._put({"op": "heartbeat"})
