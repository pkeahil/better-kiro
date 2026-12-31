"""HTTP API for frontends. Commands are POST requests. Conversations are
streamed over a WebSocket (see gateway.py).

    POST /sessions                      {"cwd"?}          -> session
    GET  /sessions                                        -> [session]
    POST /sessions/{id}/open                              -> 204
    POST /sessions/{id}/prompt          {"text"}          -> 202
    POST /sessions/{id}/cancel                            -> 204
    PUT  /sessions/{id}/config/{option}  {"value"}        -> [the session's settings]
    GET  /sessions/{id}/items?before=&limit=              -> {"start", "items"}
    POST /permissions/{id}              {"optionId"|null, "reason"?} -> 204
    GET  /directories?path=             -> {"path", "directories"}
    GET  /usage                         -> the account's plan and credits
    WS   /ws?v=2                        conversations of many sessions, see gateway.py
    GET    /workspace                                     -> workspace
    POST   /workspace/folders           {"path"}          -> workspace
    DELETE /workspace/folders?path=                       -> workspace
    PUT    /workspace/hidden-sessions/{id}                -> workspace
    DELETE /workspace/hidden-sessions/{id}                -> workspace

A session is ``{"id", "cwd", "title", "updatedAt", "createdAt"}``. ``GET /sessions`` lists
every session Kiro has stored, newest first. A stored session must be opened
before its other endpoints work. Opening it makes Kiro replay its history into
the session's conversation. Sessions created with ``POST /sessions`` are
already open. Subscribing to a session over the WebSocket opens it too.

``GET /sessions/{id}/items`` returns the items just before position ``before``,
for a frontend that holds only the newest ones and is scrolling up. The
session must be open (subscribing to it opens it). See conversation.py for how
positions work.

``GET /usage`` returns what ``/usage`` shows in Kiro CLI: the plan, credits
used per kind, bonus credits and when the billing cycle resets. It comes from
the Kiro extension ``_kiro/account/getUsage``, whose shape Kiro doesn't
document, so it is passed through as Kiro sends it.

``GET /directories`` lists the folders inside a folder, so a frontend can
offer completions when choosing a new session's working directory. Without
``path`` it lists the server's own working directory, which is also the
default ``cwd`` for new sessions. It returns folder names only, never file
names or contents.

A workspace is ``{"folders", "hiddenSessions"}``: which folders the sidebar
shows and which sessions are hidden from it. It is stored by this server in
``~/.config/better-kiro/workspace.json`` (see workspace.py). On first use it
is filled with the folders of the sessions Kiro already has. Creating or
opening a session adds its folder, and opening a session un-hides it.

Protection against web pages and DNS rebinding:
    Requests with ``Host`` header outside KIRO_ACP_ALLOWED_HOSTS - rejected.
    Requests with ``Origin`` header outside KIRO_ACP_CORS_ORIGINS - rejected.
    Requests with no ``Origin`` header (curl, a TUI, a desktop app) - allowed.
    The same checks apply to the WebSocket handshake. Browsers don't apply
    CORS to WebSockets, so without the Origin check any web page could connect.

The built frontend (``npm run build`` in frontend/) is served at ``/`` by this
same server, so ``uv run kiro-acp`` is all that's needed to use the app. The
page then calls the API on the address it was loaded from. If the frontend
hasn't been built, ``/`` says how to build it.

Environment:
    KIRO_ACP_CORS_ORIGINS  Comma-separated list of other frontend origins
                           allowed to call the API, such as the Vite dev
                           server. The server's own addresses are always
                           allowed. Default: http://localhost:5173
    KIRO_ACP_ALLOWED_HOSTS Comma-separated list of accepted Host header names
                           (without port). Default: localhost,127.0.0.1
    KIRO_ACP_FRONTEND_DIR  Folder of the built frontend to serve at /.
                           Default: frontend/dist in this repository
    KIRO_ACP_TOKEN         Optional. If set, every request must send the header
                           ``Authorization: Bearer <token>``. Meant for
                           non-browser clients or a server that is reachable
                           beyond this machine. A browser can't send this
                           header on a WebSocket, so it only helps programs
                           that aren't browsers.
"""

from __future__ import annotations

import asyncio
import hmac
import logging
import os
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from datetime import UTC, datetime
from pathlib import Path
from typing import NoReturn

from fastapi import (
    Depends,
    FastAPI,
    HTTPException,
    Query,
    Request,
    Response,
    WebSocket,
    WebSocketException,
)
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import HTMLResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field
from starlette.middleware.trustedhost import TrustedHostMiddleware
from starlette.requests import HTTPConnection

from .acp import JSON, AcpError
from .conversation import PAGE_SIZE
from .gateway import PROTOCOL_VERSION, GatewayConnection
from .workspace import Workspace, WorkspaceStore, normalize_folder
from .sessions import (
    InvalidSetting,
    PermissionNotFound,
    Session,
    SessionBusy,
    SessionManager,
    SessionNotFound,
    SessionSummary,
)

log = logging.getLogger(__name__)

MAX_PAGE_SIZE = 500


class CreateSessionBody(BaseModel):
    cwd: str | None = None


class PromptBody(BaseModel):
    text: str


class ConfigValueBody(BaseModel):
    value: str


class PermissionBody(BaseModel):
    optionId: str | None = None  # null cancels the request
    # The user's reason for declining. Sent with a reject option.
    reason: str | None = Field(default=None, max_length=4000)


class DirectoryListing(BaseModel):
    path: str  # the listed folder, as an absolute path
    directories: list[str]  # names of the folders inside it, sorted


# Stops a huge folder from producing a huge response. A person picking a
# folder types a few letters to narrow the list long before this matters.
MAX_LISTED_DIRECTORIES = 1000


def _list_directories(folder: Path) -> list[str]:
    names = [entry.name for entry in os.scandir(folder) if entry.is_dir()]
    names.sort(key=str.lower)
    return names[:MAX_LISTED_DIRECTORIES]


class SessionOut(BaseModel):
    id: str
    cwd: str
    title: str | None = None  # Kiro sets this after the first prompt.
    updatedAt: str | None = None
    createdAt: str | None = None

    # cwd is normalized the same way as workspace folders, so a frontend can
    # match a session to its folder by comparing the two strings.
    @classmethod
    def of(cls, session: Session) -> SessionOut:
        return cls(id=session.id, cwd=normalize_folder(session.cwd))

    @classmethod
    def of_summary(cls, summary: SessionSummary) -> SessionOut:
        return cls(
            id=summary.id,
            cwd=normalize_folder(summary.cwd),
            title=summary.title,
            updatedAt=summary.updated_at,
            createdAt=summary.created_at,
        )


class WorkspaceOut(BaseModel):
    folders: list[str]
    hiddenSessions: list[str]

    @classmethod
    def of(cls, workspace: Workspace) -> WorkspaceOut:
        return cls(
            folders=workspace.folders,
            hiddenSessions=workspace.hidden_sessions
        )


class FolderBody(BaseModel):
    path: str


def origin_allowed(origin: str | None, allowed_origins: list[str]) -> bool:
    """Whether a request may come from this page.

    Browsers put the page's address in the ``Origin`` header and page
    JavaScript cannot change it. Programs that are not browsers send no
    ``Origin``, so those requests pass.
    """
    return origin is None or origin in allowed_origins


def token_valid(authorization: str | None, expected: str | None) -> bool:
    """Whether the ``Authorization: Bearer`` header matches the token. Always
    true when no token is configured."""
    if not expected:
        return True

    supplied = (authorization or "").removeprefix("Bearer ").strip()
    return hmac.compare_digest(supplied, expected)


def _refuse(connection: HTTPConnection, status_code: int, detail: str) -> NoReturn:
    """Turn a request away. A WebSocket handshake is refused with a 403, and
    an ordinary request gets the given status."""
    if connection.scope["type"] == "websocket":
        raise WebSocketException(code=1008, reason=detail)
    raise HTTPException(status_code=status_code, detail=detail)


# The two checks below apply to every route, including the WebSocket, so a new
# route can't skip them by accident. They take an HTTPConnection, which both
# kinds of connection are, instead of a Request.
def require_trusted_origin(connection: HTTPConnection) -> None:
    if not origin_allowed(
        connection.headers.get("origin"),
        connection.app.state.allowed_origins
    ):
        _refuse(connection, 403, "origin not allowed")


def require_token(connection: HTTPConnection) -> None:
    if not token_valid(
        connection.headers.get("authorization"),
        connection.app.state.token
    ):
        _refuse(connection, 401, "invalid or missing token")


def _env_list(name: str, default: str) -> list[str]:
    values = os.environ.get(name, default).split(",")
    return [value.strip() for value in values if value.strip()]


def get_manager(request: Request) -> SessionManager:
    return request.app.state.manager


async def get_workspace(
    request: Request,
    manager: SessionManager = Depends(get_manager)
) -> WorkspaceStore:
    """The workspace store, created on first use with the folders of the
    sessions Kiro already has, most recently active first."""
    store: WorkspaceStore = request.app.state.workspace
    if not store.exists:
        summaries = await manager.list_sessions()
        await store.seed(dict.fromkeys(
            normalize_folder(summary.cwd) for summary in summaries
        ))
    return store


# This file is server/src/kiro_acp/api.py, so the repository is three up.
DEFAULT_FRONTEND_DIR = Path(__file__).resolve().parents[3] / "frontend" / "dist"

NOT_BUILT_PAGE = """<!doctype html>
<title>Better Kiro</title>
<p>The frontend hasn't been built yet. To build it, run:</p>
<pre>cd frontend
npm install
npm run build</pre>
<p>Then reload this page. For development with hot reload, run
<code>npm run dev</code> in frontend/ and open http://localhost:5173 instead.</p>
"""


def _own_origins(hosts: list[str]) -> list[str]:
    """The addresses a page served by this server has, for the Origin check.
    Without them, the server would refuse requests from its own frontend."""
    port = os.environ.get("KIRO_ACP_PORT", "8000")
    return [f"http://{host}:{port}" for host in hosts]


def create_app(
    manager: SessionManager | None = None,
    workspace: WorkspaceStore | None = None
) -> FastAPI:
    @asynccontextmanager
    async def lifespan(app: FastAPI) -> AsyncIterator[None]:
        app.state.manager = manager or SessionManager()
        await app.state.manager.start()

        try:
            yield
        finally:
            await app.state.manager.close()

    app = FastAPI(
        title="kiro-acp",
        lifespan=lifespan,
        dependencies=[Depends(require_trusted_origin), Depends(require_token)],
    )
    app.state.token = os.environ.get("KIRO_ACP_TOKEN")
    app.state.workspace = workspace or WorkspaceStore()
    allowed_hosts = _env_list("KIRO_ACP_ALLOWED_HOSTS", "localhost,127.0.0.1")
    app.state.allowed_origins = [
        *_own_origins(allowed_hosts),
        *_env_list("KIRO_ACP_CORS_ORIGINS", "http://localhost:5173"),
    ]

    app.add_middleware(
        CORSMiddleware,
        allow_origins=app.state.allowed_origins,
        allow_methods=["*"],
        allow_headers=["*"],
    )
    app.add_middleware(TrustedHostMiddleware, allowed_hosts=allowed_hosts)

    @app.exception_handler(SessionNotFound)
    @app.exception_handler(PermissionNotFound)
    async def not_found(request: Request, exc: Exception) -> JSONResponse:
        return JSONResponse({"detail": f"not found: {exc}"}, status_code=404)

    @app.exception_handler(AcpError)
    async def agent_error(request: Request, exc: AcpError) -> JSONResponse:
        # Kiro rejected the request. 502: the failure is in the service
        # behind this server, not in the client's request.
        return JSONResponse(
            {"detail": f"kiro: {exc.message}"},
            status_code=502
        )

    @app.exception_handler(InvalidSetting)
    async def invalid_setting(request: Request, exc: InvalidSetting) -> JSONResponse:
        return JSONResponse({"detail": str(exc)}, status_code=422)

    @app.exception_handler(SessionBusy)
    async def busy(request: Request, exc: SessionBusy) -> JSONResponse:
        return JSONResponse(
            {"detail": "a turn is already running"},
            status_code=409
        )

    @app.websocket("/ws")
    async def gateway_socket(websocket: WebSocket) -> None:
        # The Origin and token checks already ran, as app-wide dependencies.
        if websocket.query_params.get("v", str(PROTOCOL_VERSION)) != str(PROTOCOL_VERSION):
            # Closing before accepting refuses the handshake with a 403.
            await websocket.close(code=1008)
            return

        await GatewayConnection(websocket, websocket.app.state.manager).run()

    @app.post("/sessions", status_code=201)
    async def create_session(
        body: CreateSessionBody,
        manager: SessionManager = Depends(get_manager),
        store: WorkspaceStore = Depends(get_workspace)
    ) -> SessionOut:

        cwd = normalize_folder(body.cwd) if body.cwd else os.getcwd()
        if not Path(cwd).is_dir():
            raise HTTPException(
                status_code=400,
                detail=f"not a directory: {cwd}"
            )

        session = SessionOut.of(await manager.create_session(cwd))
        await store.add_folder(cwd)
        # Kiro only reports the times in listings. A new session was just
        # created and active, so both are the current time.
        session.updatedAt = session.createdAt = datetime.now(UTC).isoformat()
        return session

    @app.get("/directories")
    async def list_directories(path: str | None = None) -> DirectoryListing:
        folder = Path(normalize_folder(path) if path else os.getcwd())

        try:
            # scandir blocks, so it runs in a thread to keep the server
            # responsive while a slow or large folder is read.
            names = await asyncio.to_thread(_list_directories, folder)

        except (FileNotFoundError, NotADirectoryError):
            raise HTTPException(
                status_code=404,
                detail=f"not a directory: {folder}"
            ) from None

        except PermissionError:
            raise HTTPException(
                status_code=403,
                detail=f"permission denied: {folder}"
            ) from None

        return DirectoryListing(path=str(folder), directories=names)

    @app.get("/sessions")
    async def list_sessions(
        manager: SessionManager = Depends(get_manager)
    ) -> list[SessionOut]:
        summaries = await manager.list_sessions()
        return [SessionOut.of_summary(s) for s in summaries]

    @app.post("/sessions/{session_id}/open", status_code=204)
    async def open_session(
        session_id: str,
        manager: SessionManager = Depends(get_manager),
        store: WorkspaceStore = Depends(get_workspace)
    ) -> Response:
        session = await manager.open_session(session_id)
        # Opening a session means the user wants it in view.
        await store.show_session(session_id)
        await store.add_folder(session.cwd)
        return Response(status_code=204)

    @app.get("/workspace")
    async def get_workspace_view(
        store: WorkspaceStore = Depends(get_workspace)
    ) -> WorkspaceOut:
        return WorkspaceOut.of(store.get())

    @app.post("/workspace/folders")
    async def add_folder(
        body: FolderBody,
        store: WorkspaceStore = Depends(get_workspace)
    ) -> WorkspaceOut:
        folder = normalize_folder(body.path)
        if not Path(folder).is_dir():
            raise HTTPException(
                status_code=400,
                detail=f"not a directory: {folder}"
            )
        return WorkspaceOut.of(await store.add_folder(folder))

    @app.delete("/workspace/folders")
    async def remove_folder(
        path: str,
        store: WorkspaceStore = Depends(get_workspace)
    ) -> WorkspaceOut:
        # Only removes the folder from view. Its sessions stay in Kiro.
        return WorkspaceOut.of(await store.remove_folder(path))

    @app.put("/workspace/hidden-sessions/{session_id}")
    async def hide_session(
        session_id: str,
        store: WorkspaceStore = Depends(get_workspace)
    ) -> WorkspaceOut:
        # Only hides the session from view. It stays in Kiro.
        return WorkspaceOut.of(await store.hide_session(session_id))

    @app.delete("/workspace/hidden-sessions/{session_id}")
    async def show_session(
        session_id: str,
        store: WorkspaceStore = Depends(get_workspace)
    ) -> WorkspaceOut:
        return WorkspaceOut.of(await store.show_session(session_id))

    @app.post("/sessions/{session_id}/prompt", status_code=202)
    async def send_prompt(
        session_id: str,
        body: PromptBody,
        manager: SessionManager = Depends(get_manager)
    ) -> None:
        await manager.send_prompt(session_id, body.text)

    @app.post("/sessions/{session_id}/cancel", status_code=204)
    async def cancel(
        session_id: str,
        manager: SessionManager = Depends(get_manager)
    ) -> Response:
        await manager.cancel(session_id)
        return Response(status_code=204)

    @app.put("/sessions/{session_id}/config/{option_id}")
    async def set_config_option(
        session_id: str,
        option_id: str,
        body: ConfigValueBody,
        manager: SessionManager = Depends(get_manager)
    ) -> list[JSON]:
        """Change the session's model, agent (``mode``) or ``effortLevel``.
        Returns the session's settings as they are now. They are also sent
        to the session's subscribers, like any other change."""
        return await manager.set_config_option(session_id, option_id, body.value)

    @app.get("/sessions/{session_id}/items")
    async def list_items(
        session_id: str,
        before: int = Query(ge=0),
        limit: int = Query(default=PAGE_SIZE, ge=1, le=MAX_PAGE_SIZE),
        manager: SessionManager = Depends(get_manager)
    ) -> Response:
        session = manager.get_session(session_id)  # 404 if it isn't open
        return Response(
            session.conversation.page_json(before, limit),
            media_type="application/json"
        )

    @app.get("/usage")
    async def usage(manager: SessionManager = Depends(get_manager)) -> JSON:
        result = await manager.usage()
        if not isinstance(result, dict) or not result.get("success"):
            message = result.get("message") if isinstance(result, dict) else None
            raise HTTPException(
                status_code=502,
                detail=f"kiro: {message or 'could not get usage'}"
            )
        return result.get("data") or {}

    @app.post("/permissions/{permission_id}", status_code=204)
    async def resolve_permission(
        permission_id: str,
        body: PermissionBody,
        manager: SessionManager = Depends(get_manager),
    ) -> Response:
        manager.resolve_permission(permission_id, body.optionId, body.reason)
        return Response(status_code=204)

    # The frontend, at /. Added last, so the API routes above are matched
    # first and the files only serve what's left.
    frontend_dir = Path(
        os.environ.get("KIRO_ACP_FRONTEND_DIR") or DEFAULT_FRONTEND_DIR
    )
    if (frontend_dir / "index.html").is_file():
        app.mount("/", StaticFiles(directory=frontend_dir, html=True))
    else:
        log.warning(
            "No built frontend in %s, so / only says how to build it.",
            frontend_dir
        )

        @app.get("/", response_class=HTMLResponse, include_in_schema=False)
        async def frontend_not_built() -> str:
            return NOT_BUILT_PAGE

    return app


app = create_app()
