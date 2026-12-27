"""The conversation of one session, built from the events Kiro sends.

Kiro describes a conversation as a stream of small events: a piece of text, a
tool call starting, a status change. A frontend wants the finished result: a
list of messages. This module turns the first into the second, so every
frontend gets it from the server and none has to do it again.

A conversation has:

* ``items``: what is shown, oldest first. An item is a dict whose ``kind`` is
  one of ``user``, ``agent``, ``thought``, ``tool`` or ``error``. Items are only
  ever added at the end or changed in place, never removed, so an item can be
  named by its position in the list.

A frontend usually holds only the newest items. A snapshot carries the last
``PAGE_SIZE`` of them, with ``start``, the position of the first one, and older
ones are fetched a page at a time as the user scrolls up. Positions always
count from the start of the whole conversation, so they mean the same thing to
every frontend whatever it holds.
* ``permissions``: requests waiting for the user's answer.
* ``busy``: whether the agent is working on a prompt.
* ``commands``: the commands Kiro offers in this session (its skills and
  custom agents), each ``{"name", "description", "hint", "type"}``. A command
  is run by sending ``/name`` at the start of a prompt.

``Conversation.apply`` takes one event and returns the changes it made, as small
dicts that a frontend can apply to its own copy. The changes are:

* ``{"change": "item_added", "item": {...}}``
* ``{"change": "text_appended", "index": n, "text": "..."}``
* ``{"change": "item_updated", "index": n, "item": {...}}``  the whole item.
  The item may be older than what a frontend holds. Because the whole item is
  sent, a frontend that is fetching that part of the conversation can keep the
  update and put it in place of the fetched version.
* ``{"change": "permission_added", "permission": {...}}``
* ``{"change": "permission_removed", "permissionId": "..."}``
* ``{"change": "busy", "busy": true}``
* ``{"change": "commands", "commands": [...]}``  the whole new list

Events that don't change anything shown (most of what Kiro sends, such as
status and usage updates) produce no changes.

The events are of two kinds. ``update`` carries one of Kiro's ``session/update``
notifications. The rest are created by this server: ``user_message``,
``turn_start``, ``turn_end``, ``error``, ``permission_request`` and
``permission_resolved``. When a stored session is loaded, Kiro replays only its
own kind, which is why a replayed prompt arrives as ``user_message_chunk``.
"""

from __future__ import annotations

import json
import re
from typing import Any

JSON = dict[str, Any]

# How many items a snapshot carries, and how many an older page holds.
PAGE_SIZE = 100


class Conversation:
    def __init__(self) -> None:
        self.items: list[JSON] = []
        self.permissions: list[JSON] = []
        self.busy = False
        self.commands: list[JSON] = []
        # Where the first item for each tool call is, to find it again fast.
        self._tool_positions: dict[str, int] = {}

    def snapshot_json(self, limit: int = PAGE_SIZE) -> str:
        """The conversation as JSON text, with only its newest ``limit`` items.

        ``start`` is the position of the first item included, so a frontend
        knows whether older ones exist. The text is made immediately, so what
        is sent can't be changed by events that arrive while it waits to go
        out.
        """
        start = max(0, len(self.items) - limit)
        return json.dumps(
            {
                "start": start,
                "items": self.items[start:],
                "permissions": self.permissions,
                "busy": self.busy,
                "commands": self.commands,
            },
            ensure_ascii=False,
        )

    def page_json(self, before: int, limit: int = PAGE_SIZE) -> str:
        """The ``limit`` items just before position ``before``, as JSON text:
        ``{"start", "items"}``. ``start`` is the position of the first one."""
        before = max(0, min(before, len(self.items)))
        start = max(0, before - limit)
        return json.dumps(
            {"start": start, "items": self.items[start:before]},
            ensure_ascii=False,
        )

    def apply(self, event_type: str, data: JSON) -> list[JSON]:
        """Apply one event. Returns the changes it made, possibly none."""
        if event_type == "update":
            return self._apply_update(data)

        if event_type == "user_message":
            return self._add_item({"kind": "user", "text": data["text"]})

        if event_type == "turn_start":
            return self._set_busy(True)

        if event_type == "turn_end":
            return self._set_busy(False)

        if event_type == "error":
            return [
                *self._set_busy(False),
                *self._add_item({"kind": "error", "message": data["message"]}),
            ]

        if event_type == "permission_request":
            return self._add_permission(data)

        if event_type == "permission_resolved":
            return self._remove_permission(data["permissionId"])

        return []

    # ---- Kiro's session/update notifications -----------------------------

    def _apply_update(self, update: JSON) -> list[JSON]:
        kind = update.get("sessionUpdate")

        # Replayed history sends the user's prompts as chunks. Live prompts
        # arrive as ``user_message`` events instead.
        if kind == "user_message_chunk":
            return self._append_text("user", update.get("content"))

        if kind == "agent_message_chunk":
            return self._append_text("agent", update.get("content"))

        if kind == "agent_thought_chunk":
            return self._append_text("thought", update.get("content"))

        if kind == "tool_call":
            return self._add_tool_call(update)

        if kind == "tool_call_update":
            return self._update_tool_call(update)

        if kind == "available_commands_update":
            return self._set_commands(update.get("availableCommands") or [])

        return []

    def _set_commands(self, available: list[Any]) -> list[JSON]:
        commands = []
        for command in available:
            if not isinstance(command, dict) or not isinstance(command.get("name"), str):
                continue
            hint = (command.get("input") or {}).get("hint")
            kind = ((command.get("_meta") or {}).get("kiro") or {}).get("type")
            commands.append({
                "name": command["name"],
                "description": command.get("description") or "",
                "hint": hint if isinstance(hint, str) else None,
                "type": kind if isinstance(kind, str) else None,  # skill, custom-agent
            })

        if commands == self.commands:
            return []
        self.commands = commands
        return [{"change": "commands", "commands": commands}]

    def _append_text(self, kind: str, content: Any) -> list[JSON]:
        """Message and thought text arrives in pieces. Pieces that arrive one
        after another go into the same item. Anything in between starts a new
        one."""
        if not isinstance(content, dict) or content.get("type") != "text":
            return []

        text = content.get("text")
        if not isinstance(text, str):
            return []

        if self.items and self.items[-1]["kind"] == kind:
            self.items[-1]["text"] += text
            return [{
                "change": "text_appended",
                "index": len(self.items) - 1,
                "text": text,
            }]

        return self._add_item({"kind": kind, "text": text})

    def _add_tool_call(self, update: JSON) -> list[JSON]:
        title = update.get("title")
        status = update.get("status")
        raw_input = update.get("rawInput")
        command = raw_input.get("command") if isinstance(raw_input, dict) else None

        item: JSON = {
            "kind": "tool",
            "toolCallId": update.get("toolCallId"),
            "title": "Tool call" if title is None else title,
            "toolName": _tool_name(update),
            "status": "pending" if status is None else status,
        }
        if isinstance(command, str):
            item["command"] = command  # shell commands are shown as such
        elif "rawInput" in update:
            item["input"] = raw_input  # other tools show their raw input

        tool_call_id = item["toolCallId"]
        if isinstance(tool_call_id, str):
            self._tool_positions.setdefault(tool_call_id, len(self.items))

        return self._add_item(item)

    def _update_tool_call(self, update: JSON) -> list[JSON]:
        position = self._tool_positions.get(update.get("toolCallId"))
        if position is None:
            return []

        item = self.items[position]
        fields: JSON = {}

        if update.get("status"):
            fields["status"] = update["status"]
        if update.get("title"):
            fields["title"] = update["title"]

        output = _tool_output(update)
        if output is not None:
            fields["output"] = output

        if not fields:
            return []

        item.update(fields)
        return [{"change": "item_updated", "index": position, "item": dict(item)}]

    # ---- the rest --------------------------------------------------------

    def _add_item(self, item: JSON) -> list[JSON]:
        self.items.append(item)
        # The change gets its own copy. The stored item keeps changing as
        # text arrives, and the change must say what it was at this moment.
        return [{"change": "item_added", "item": dict(item)}]

    def _set_busy(self, busy: bool) -> list[JSON]:
        if self.busy == busy:
            return []
        self.busy = busy
        return [{"change": "busy", "busy": busy}]

    def _add_permission(self, data: JSON) -> list[JSON]:
        tool_call = data.get("toolCall") or {}
        title = tool_call.get("title")

        permission: JSON = {
            "permissionId": data["permissionId"],
            "title": "The agent wants to use a tool" if title is None else title,
            "options": data.get("options") or [],
        }
        # What Kiro says it is about to run, when it says.
        if data.get("toolName"):
            permission["toolName"] = data["toolName"]
        if data.get("command"):
            permission["command"] = data["command"]

        self.permissions.append(permission)
        return [{"change": "permission_added", "permission": dict(permission)}]

    def _remove_permission(self, permission_id: str) -> list[JSON]:
        before = len(self.permissions)
        self.permissions = [
            p for p in self.permissions if p["permissionId"] != permission_id
        ]
        if len(self.permissions) == before:
            return []
        return [{"change": "permission_removed", "permissionId": permission_id}]


def _tool_name(update: JSON) -> str:
    """Kiro sends no tool-name field. Its tool call ids start with the tool's
    name (``run_command_toolu_...``), but that format is undocumented and may
    depend on the model, so this falls back to the ACP ``kind`` (execute, read,
    edit, ...)."""
    match = re.match(r"^([a-z][a-z0-9_]*?)_toolu_", update.get("toolCallId") or "")
    if match:
        return match.group(1)
    return update.get("kind") or "tool"


def _tool_output(update: JSON) -> str | None:
    """The tool's output, in the first form available:

    1. ``content``: the ACP standard field, a list of content blocks.
    2. ``rawOutput``: Kiro sends an object (``{"output", "exitCode", ...}``)
       during a live turn, and a plain string when history is replayed.
    """
    texts = []
    for block in update.get("content") or []:
        if isinstance(block, dict) and block.get("type") == "content":
            inner = block.get("content")
            if isinstance(inner, dict) and inner.get("type") == "text":
                texts.append(inner.get("text", ""))
    if texts:
        return "\n".join(texts)

    raw = update.get("rawOutput")
    if raw is None:
        return None
    if isinstance(raw, str):
        return raw
    if isinstance(raw, dict) and isinstance(raw.get("output"), str):
        return raw["output"]
    return json.dumps(raw, indent=2, ensure_ascii=False)
