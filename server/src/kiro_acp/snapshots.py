"""Kiro's saved copies of files, read from disk.

Whenever a file tool finishes, Kiro keeps a copy of the file from before and
after the edit, in its own folder. The tool's ACP update says which copy, in
``_meta.kiro.checkpoint.original`` (before) and ``.modified`` (after), as an
address like::

    kiro-snapshot-v2://sess_3ea33bbb-...:0141c25a/?originalPath%3Dt.py

The copy is a file at::

    <kiro home>/sessions/<a folder Kiro names>/<session id>/snapshots/<id>/<path>

This layout is not documented, and Kiro can change it. Nothing here is needed
for the app to work: where a copy can't be found or read, the caller does what
it would do without one. To turn this off, set ``KIRO_ACP_SNAPSHOTS=0``, or
make ``read_original`` return None, which is the only place the layout is used.
"""

from __future__ import annotations

import os
import re
from pathlib import Path
from urllib.parse import unquote

# Files larger than this are not read.
MAX_BYTES = 2_000_000

_SESSION_ID = re.compile(r"^sess_[A-Za-z0-9-]+$")
_SNAPSHOT_ID = re.compile(r"^[0-9a-f]+$")
_ADDRESS = re.compile(r"^kiro-snapshot-v2://([^:/]+):([^/]+)/\?(.+)$")


def enabled() -> bool:
    return os.environ.get("KIRO_ACP_SNAPSHOTS", "1") != "0"


def _kiro_home() -> Path:
    return Path(os.environ.get("KIRO_HOME") or Path.home() / ".kiro")


def read_original(address: str) -> str | None:
    """The text of the file copy that ``address`` names, or None if the
    address isn't one this understands, the copy isn't there, or it is not
    text or is too large."""
    if not enabled():
        return None

    match = _ADDRESS.match(address)
    if not match:
        return None
    session_id, snapshot_id, query = match.groups()
    if not _SESSION_ID.match(session_id) or not _SNAPSHOT_ID.match(snapshot_id):
        return None

    # The "=" in "originalPath=t.py" is sent as %3D, so decode before reading.
    query = unquote(query)
    if not query.startswith("originalPath="):
        return None
    relative = Path(query.removeprefix("originalPath="))
    if relative.is_absolute() or ".." in relative.parts or not relative.parts:
        return None

    for folder in (_kiro_home() / "sessions").glob(f"*/{session_id}/snapshots/{snapshot_id}"):
        file = (folder / relative).resolve()
        # The path comes from an address in Kiro's messages. It must end up
        # inside the snapshot's folder.
        if not file.is_relative_to(folder.resolve()) or not file.is_file():
            continue
        try:
            if file.stat().st_size > MAX_BYTES:
                return None
            return file.read_text(encoding="utf-8")
        except (OSError, UnicodeDecodeError):
            return None
    return None
