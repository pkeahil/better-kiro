"""Which folders and sessions the sidebar shows.

Kiro stores the sessions themselves. This module stores only the view:

* ``folders``: the working directories shown in the sidebar, most recently
  added first. On first use they are filled in most recently active first.
* ``hidden_sessions``: ids of sessions the user removed from view. They are
  still stored by Kiro and can be opened again.

The view lives in ``$XDG_CONFIG_HOME/better-kiro/workspace.json``, which is
usually ``~/.config/better-kiro/workspace.json``. Keeping it on the server,
not in a browser, means every frontend shows the same view.
"""

from __future__ import annotations

import asyncio
import json
import logging
import os
import tempfile
from collections.abc import Iterable
from dataclasses import dataclass, field
from pathlib import Path

log = logging.getLogger(__name__)


def config_dir() -> Path:
    base = os.environ.get("XDG_CONFIG_HOME") or os.path.expanduser("~/.config")
    return Path(base) / "better-kiro"


def normalize_folder(path: str) -> str:
    """Return ``path`` as an absolute path, with ``~`` expanded and no
    trailing slash.

    Symlinks are not resolved. Kiro records a session's working directory as
    it was given, so ``/tmp`` and ``/private/tmp`` are different folders to
    it, and they have to stay different here for sessions to match their
    folder.
    """
    return os.path.normpath(os.path.abspath(os.path.expanduser(path)))


@dataclass
class Workspace:
    folders: list[str] = field(default_factory=list)
    hidden_sessions: list[str] = field(default_factory=list)


class WorkspaceStore:
    """Reads and writes the workspace file. All changes go through one lock,
    so two requests at once can't overwrite each other's change."""

    def __init__(self, path: Path | None = None) -> None:
        self._path = path or config_dir() / "workspace.json"
        self._lock = asyncio.Lock()
        self._workspace: Workspace | None = None

    @property
    def exists(self) -> bool:
        return self._path.exists()

    def get(self) -> Workspace:
        if self._workspace is None:
            self._workspace = self._read()
        return self._workspace

    async def seed(self, folders: Iterable[str]) -> Workspace:
        """Create the file with these folders, if it doesn't exist yet."""
        async with self._lock:
            if not self.exists:
                self._workspace = Workspace(folders=list(folders))
                self._write(self._workspace)
            return self.get()

    async def add_folder(self, folder: str) -> Workspace:
        """Add a folder at the top of the list. A folder already in the list
        stays where it is."""
        return await self._change(
            lambda w: _add(w.folders, normalize_folder(folder), first=True)
        )

    async def remove_folder(self, folder: str) -> Workspace:
        return await self._change(
            lambda w: _remove(w.folders, normalize_folder(folder))
        )

    async def hide_session(self, session_id: str) -> Workspace:
        return await self._change(
            lambda w: _add(w.hidden_sessions, session_id)
        )

    async def show_session(self, session_id: str) -> Workspace:
        return await self._change(
            lambda w: _remove(w.hidden_sessions, session_id)
        )

    async def _change(self, apply) -> Workspace:
        """Apply a change and save it. ``apply`` returns whether anything
        changed, so a no-op doesn't rewrite the file."""
        async with self._lock:
            workspace = self.get()
            if apply(workspace):
                self._write(workspace)
            return workspace

    def _read(self) -> Workspace:
        try:
            data = json.loads(self._path.read_text())
        except FileNotFoundError:
            return Workspace()
        except json.JSONDecodeError:
            # Keep the broken file for the user to look at, and start fresh
            # instead of failing every request.
            backup = self._path.with_suffix(".json.broken")
            self._path.replace(backup)
            log.warning("workspace file was not valid JSON; moved to %s", backup)
            return Workspace()

        return Workspace(
            folders=[f for f in data.get("folders", []) if isinstance(f, str)],
            hidden_sessions=[
                s for s in data.get("hiddenSessions", []) if isinstance(s, str)
            ],
        )

    def _write(self, workspace: Workspace) -> None:
        """Write the file atomically: a crash mid-write leaves the old file,
        never a half-written one. Only the user can read it."""
        self._path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
        data = {
            "version": 1,
            "folders": workspace.folders,
            "hiddenSessions": workspace.hidden_sessions,
        }

        fd, temp_path = tempfile.mkstemp(
            dir=self._path.parent, prefix=".workspace-", suffix=".json"
        )
        try:
            with os.fdopen(fd, "w") as file:
                json.dump(data, file, indent=2)
                file.write("\n")
            os.chmod(temp_path, 0o600)
            os.replace(temp_path, self._path)
        except BaseException:
            os.unlink(temp_path)
            raise


def _add(items: list[str], item: str, first: bool = False) -> bool:
    if item in items:
        return False
    if first:
        items.insert(0, item)
    else:
        items.append(item)
    return True


def _remove(items: list[str], item: str) -> bool:
    if item not in items:
        return False
    items.remove(item)
    return True
