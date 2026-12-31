"""Asyncio client for `kiro-cli acp` (JSON-RPC 2.0 over stdio, one JSON object
per line).

This module only speaks the protocol. It knows nothing about HTTP, sessions or
rendering. Callers plug in two handlers:

* ``on_notification(method, params)``: sync, called in arrival order from the
  reader task. Keep it fast (push to a queue, don't await).
* ``on_request(method, params)``: async, called for requests from the agent
  (for example ``session/request_permission``). It runs in its own task, so it
  can wait on a user for as long as needed. Its return value becomes the
  JSON-RPC ``result``. Raise ``AcpError`` to send an error reply instead.
"""

from __future__ import annotations

import asyncio
import contextlib
import json
import logging
import os
import shutil
from collections.abc import Awaitable, Callable
from typing import Any, Self

log = logging.getLogger(__name__)

JSON = dict[str, Any]
NotificationHandler = Callable[[str, JSON], None]
RequestHandler = Callable[[str, JSON], Awaitable[Any]]

METHOD_NOT_FOUND = -32601
INTERNAL_ERROR = -32603

# One ACP message is one line. Tool output can be large, so raise asyncio's
# 64 KiB default.
_STDOUT_LIMIT = 64 * 1024 * 1024


class AcpError(Exception):
    """
    A JSON-RPC error, either received from the agent or raised by a request
    handler.
    """

    def __init__(self, code: int, message: str, data: Any = None) -> None:
        super().__init__(f"[{code}] {message}")
        self.code = code
        self.message = message
        self.data = data

    def to_json(self) -> JSON:
        error: JSON = {"code": self.code, "message": self.message}
        if self.data is not None:
            error["data"] = self.data

        return error


class AcpConnectionClosed(Exception):
    """The agent process exited or closed stdout."""


def default_command() -> list[str]:
    """Locate kiro-cli. Override the path with KIRO_CLI_PATH."""
    path = (
        os.environ.get("KIRO_CLI_PATH")
        or shutil.which("kiro-cli")
        or os.path.expanduser("~/.local/bin/kiro-cli")
    )

    return [path, "acp", "--agent-engine=v3"]


async def _no_requests(method: str, params: JSON) -> Any:
    raise AcpError(METHOD_NOT_FOUND, "Method not found")


class AcpClient:
    def __init__(
        self,
        command: list[str] | None = None,
        *,
        on_notification: NotificationHandler | None = None,
        on_request: RequestHandler | None = None,
    ) -> None:
        self._command = command or default_command()
        self._on_notification = on_notification or (
            lambda method,
            params: None
        )
        self._on_request = on_request or _no_requests

        self._proc: asyncio.subprocess.Process | None = None
        self._next_id = 0
        self._pending: dict[int, asyncio.Future[Any]] = {}
        self._write_lock = asyncio.Lock()
        self._reader_task: asyncio.Task[None] | None = None
        self._stderr_task: asyncio.Task[None] | None = None
        self._handler_tasks: set[asyncio.Task[None]] = set()
        self._closed = False

    # ---- lifecycle -------------------------------------------------------

    async def start(self) -> None:
        if self._proc is not None:
            raise RuntimeError("already started")

        self._proc = await asyncio.create_subprocess_exec(
            *self._command,
            stdin=asyncio.subprocess.PIPE,
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.PIPE,
            limit=_STDOUT_LIMIT,
        )

        self._reader_task = asyncio.create_task(
            self._read_loop(),
            name="acp-reader"
        )
        self._stderr_task = asyncio.create_task(
            self._drain_stderr(),
            name="acp-stderr"
        )

    async def close(self) -> None:
        """
        Close stdin (which ends the agent), then terminate and kill if
        it lingers.
        """
        if self._closed or self._proc is None:
            return

        self._closed = True
        proc = self._proc

        if proc.stdin and not proc.stdin.is_closing():
            proc.stdin.close()

        try:
            await asyncio.wait_for(proc.wait(), timeout=5)

        except TimeoutError:
            proc.terminate()

            try:
                await asyncio.wait_for(proc.wait(), timeout=5)

            except TimeoutError:
                proc.kill()
                await proc.wait()

        tasks = [self._reader_task, self._stderr_task, *self._handler_tasks]
        for task in tasks:
            if task and not task.done():
                task.cancel()

        await asyncio.gather(*(t for t in tasks if t), return_exceptions=True)

        self._fail_pending(AcpConnectionClosed("client closed"))

    async def __aenter__(self) -> Self:
        await self.start()
        return self

    async def __aexit__(self, *exc: object) -> None:
        await self.close()

    @property
    def returncode(self) -> int | None:
        return self._proc.returncode if self._proc else None

    # ---- sending ---------------------------------------------------------

    async def request(self, method: str, params: JSON | None = None) -> Any:
        """
        Send a request and return its ``result``. Raises AcpError on an
        error reply.
        """
        self._next_id += 1
        request_id = self._next_id

        future: asyncio.Future[Any] = (
            asyncio.
            get_running_loop()
            .create_future()
        )
        self._pending[request_id] = future

        try:
            await self._send({
                "jsonrpc": "2.0",
                "id": request_id,
                "method": method,
                "params": params or {}
            })

            return await future

        finally:
            self._pending.pop(request_id, None)

    async def notify(self, method: str, params: JSON | None = None) -> None:
        await self._send({
            "jsonrpc": "2.0",
            "method": method,
            "params": params or {}
        })

    async def _send(self, message: JSON) -> None:
        if self._proc is None or self._proc.stdin is None:
            raise AcpConnectionClosed("not started")

        data = (json.dumps(message) + "\n").encode()

        async with self._write_lock:
            try:
                self._proc.stdin.write(data)
                await self._proc.stdin.drain()

            except (BrokenPipeError, ConnectionResetError) as exc:
                raise AcpConnectionClosed("agent stdin closed") from exc

    # ---- protocol helpers ------------------------------------------------

    async def initialize(
        self,
        client_info: JSON | None = None,
        client_capabilities: JSON | None = None,
    ) -> JSON:

        return await self.request("initialize", {
            "protocolVersion": 1,
            "clientCapabilities": client_capabilities or {},
            "clientInfo": client_info or {
                "name": "kiro-acp-server",
                "version": "0.1.0"
            },
        })

    async def new_session(
        self,
        cwd: str,
        mcp_servers: list[JSON] | None = None
    ) -> JSON:
        """Returns the full result. The id is ``result["sessionId"]``."""

        return await self.request("session/new", {
            "cwd": cwd,
            "mcpServers": mcp_servers or []
        })

    async def list_sessions(self, cursor: str | None = None) -> JSON:
        """
        List the sessions Kiro has stored, one page at a time. Returns
        ``{"sessions": [...], "nextCursor"?: ...}``.
        """

        params: JSON = {"cursor": cursor} if cursor else {}
        return await self.request("session/list", params)

    async def load_session(
        self,
        session_id: str,
        cwd: str,
        mcp_servers: list[JSON] | None = None
    ) -> JSON:
        """
        Resume a stored session. Before this resolves, Kiro replays the whole
        conversation as ``session/update`` notifications.
        """

        return await self.request("session/load", {
            "sessionId": session_id,
            "cwd": cwd,
            "mcpServers": mcp_servers or []
        })

    async def set_config_option(self, session_id: str, config_id: str, value: str) -> JSON:
        """
        Change one of a session's settings (ACP's session config options).
        Resolves to ``{"configOptions": [...]}``, the session's settings as they
        are now. Changing the model can add or remove other settings, such as
        the effort level.
        """

        return await self.request("session/set_config_option", {
            "sessionId": session_id,
            "configId": config_id,
            "value": value
        })

    async def prompt(self, session_id: str, content: list[JSON]) -> JSON:
        """
        Run one turn. Resolves when the turn ends,
        with ``{"stopReason": ...}``.
        """

        return await self.request("session/prompt", {
            "sessionId": session_id,
            "prompt": content
        })

    async def cancel(self, session_id: str) -> None:
        """
        Ask the agent to stop the current turn. The pending prompt then
        resolves with ``stopReason: "cancelled"``.
        """

        await self.notify("session/cancel", {"sessionId": session_id})

    # ---- receiving -------------------------------------------------------

    async def _read_loop(self) -> None:
        assert self._proc and self._proc.stdout

        try:
            while True:
                line = await self._proc.stdout.readline()

                if not line:
                    break

                try:
                    message = json.loads(line)
                except json.JSONDecodeError:
                    log.warning("non-JSON line from agent: %r", line[:200])
                    continue

                if isinstance(message, dict):
                    self._dispatch(message)

        except asyncio.CancelledError:
            raise

        except Exception:
            log.exception("ACP reader crashed")

        finally:
            await self._proc.wait()
            msg = f"agent exited with code {self._proc.returncode}"
            self._fail_pending(AcpConnectionClosed(msg))

    def _dispatch(self, message: JSON) -> None:
        method = message.get("method")

        if method is None:
            self._handle_response(message)

        elif "id" in message:
            task_name = f"acp-request-{method}"

            handle = self._handle_agent_request(
                message["id"],
                method,
                message.get("params") or {}
            )

            task = asyncio.create_task(handle, name=task_name)
            self._handler_tasks.add(task)

            task.add_done_callback(self._handler_tasks.discard)

        else:
            try:
                self._on_notification(method, message.get("params") or {})

            except Exception:
                log.exception("notification handler failed for %s", method)

    def _handle_response(self, message: JSON) -> None:
        future = self._pending.get(message.get("id"))  # type: ignore[arg-type]

        if future is None or future.done():
            return

        if "error" in message:
            err = message["error"] or {}

            future.set_exception(AcpError(
                err.get("code", INTERNAL_ERROR),
                err.get("message", ""),
                err.get("data")
            ))

        else:
            future.set_result(message.get("result"))

    async def _handle_agent_request(
        self,
        request_id: Any,
        method: str,
        params: JSON
    ) -> None:
        reply: JSON = {"jsonrpc": "2.0", "id": request_id}

        try:
            reply["result"] = await self._on_request(method, params)

        except AcpError as exc:
            reply["error"] = exc.to_json()

        except asyncio.CancelledError:
            raise

        except Exception as exc:
            log.exception("request handler failed for %s", method)
            reply["error"] = {"code": INTERNAL_ERROR, "message": str(exc)}

        with contextlib.suppress(AcpConnectionClosed):
            await self._send(reply)

    def _fail_pending(self, exc: Exception) -> None:
        for future in self._pending.values():
            if not future.done():
                future.set_exception(exc)

        self._pending.clear()

    async def _drain_stderr(self) -> None:
        assert self._proc and self._proc.stderr

        async for line in self._proc.stderr:
            log.debug(
                "kiro-cli stderr: %s",
                line.decode(errors="replace").rstrip()
            )
