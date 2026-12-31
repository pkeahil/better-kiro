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
A sub-agent is one ``tool`` item with ``agentName`` and ``children``: what it
does is listed in ``children``, in order, instead of as items of their own.
A child is a ``tool`` item, or a ``thought`` or ``agent`` item with ``text``
(the sub-agent's own thinking and messages).
It also has ``explanation`` (why the agent started it, when Kiro says), and
``startedAt`` and ``endedAt`` (ISO timestamps, when Kiro sends them).
Kiro marks a sub-agent's tool call with ``_meta.kiro.kind == "agent-subtask"``
and an ``agentSubtaskId``, and every tool call, thought and message of the
sub-agent carries the same ``agentSubtaskId``. A change to a child is sent as an update to its
sub-agent's item. A permission request from a sub-agent's tool names the
sub-agent (``agentName`` and ``agentToolCallId``).

* ``commands``: the commands Kiro offers in this session (its skills and
  custom agents), each ``{"name", "description", "hint", "type"}``. A command
  is run by sending ``/name`` at the start of a prompt.
* ``configOptions``: the settings of the session that the app lets the user
  change: the agent (Kiro's ``mode``), the ``model`` and the ``effortLevel``,
  when Kiro offers them. Each is ``{"id", "name", "currentValue", "options":
  [{"value", "name", "description"?, "rate"?, "hasEffort"?}, ...]}``, where
  ``rate`` is the credits a model costs, relative to the others. They come from
  the ``configOptions`` Kiro returns when a session is created, loaded or
  changed, and from ``config_option_update``. Each time, the whole list is
  replaced: choosing a model with effort levels adds ``effortLevel``, and
  choosing one without removes it.

* ``context``: how full the session's context window is, or null until Kiro
  says: ``{"percentage", "summarizationThreshold", "breakdown"}``. ``percentage``
  is of the window, from 0 to 100. Kiro summarizes the conversation at
  ``summarizationThreshold`` (80). ``breakdown`` says what fills it, as
  ``{category: {"tokens", "percent", ...}}`` for ``contextFiles`` (with the
  ``items``, each file's ``name`` and ``tokens``), ``tools``, ``memory``,
  ``kiroResponses``, ``yourPrompts`` and ``sessionFiles``. Kiro sends the
  breakdown with some updates and not others, so the latest one is kept.
* ``sessionCredits``: the credits the whole session has used, or null until
  Kiro says. Kiro keeps this across a quit, and replays it on load.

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
* ``{"change": "config_options", "configOptions": [...]}``  the whole new list
* ``{"change": "context", "context": {...}}``  the whole new context usage
* ``{"change": "session_credits", "credits": 0.15}``  the new total

Events that don't change anything shown (most of what Kiro sends, such as
status and usage updates) produce no changes.

The events are of two kinds. ``update`` carries one of Kiro's ``session/update``
notifications. The rest are created by this server: ``user_message``,
``turn_start``, ``turn_end``, ``error``, ``permission_request``,
``permission_resolved`` and ``session_config`` (``{"configOptions"}``, from a
session's creation or load).

Besides messages and tool calls, an item can be a ``turn_summary``:
``{"kind": "turn_summary", "credits", "elapsedMs"}``, added when a turn ends
(Kiro's ``turn_completion``), with what the turn cost and how long it took.
Either may be null. When a stored session is loaded, Kiro replays only its
own kind, which is why a replayed prompt arrives as ``user_message_chunk``.
"""

from __future__ import annotations

import json
import re
from collections.abc import Callable
from typing import Any

JSON = dict[str, Any]

# How many items a snapshot carries, and how many an older page holds.
PAGE_SIZE = 100


class Conversation:
    def __init__(self, read_snapshot: Callable[[str], str | None] | None = None) -> None:
        """read_snapshot turns the address of one of Kiro's saved copies of a
        file into its text (see snapshots.py). Without it, a replacement
        whose position wasn't sent live has no position."""
        self._read_snapshot = read_snapshot
        self.items: list[JSON] = []
        self.permissions: list[JSON] = []
        self.busy = False
        self.commands: list[JSON] = []
        self.config_options: list[JSON] = []
        self.context: JSON | None = None
        self.session_credits: float | None = None
        # Where each tool call is, to find it again fast: the position of its
        # item, and its place in that item's children if it is a sub-agent's.
        self._tool_positions: dict[str, tuple[int, int | None]] = {}
        # Each sub-agent's item position, by its agentSubtaskId.
        self._subagents: dict[str, int] = {}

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
                "configOptions": self.config_options,
                "context": self.context,
                "sessionCredits": self.session_credits,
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

        if event_type == "session_config":
            return self._set_config_options(data.get("configOptions") or [])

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
            return self._append_text("agent", update.get("content"), _subtask_id(update))

        if kind == "agent_thought_chunk":
            return self._append_text("thought", update.get("content"), _subtask_id(update))

        if kind == "tool_call":
            return self._add_tool_call(update)

        if kind == "tool_call_update":
            return self._update_tool_call(update)

        if kind == "available_commands_update":
            return self._set_commands(update.get("availableCommands") or [])
        if kind == "config_option_update":
            return self._set_config_options(update.get("configOptions") or [])

        if kind == "session_info_update":
            return self._apply_session_info(update)

        return []

    def _apply_session_info(self, update: JSON) -> list[JSON]:
        """Kiro's ``session_info_update`` carries many things, told apart by
        ``_meta.kiro.kind``. Three are used: ``context_usage`` (how full the
        context is), ``turn_completion`` (what a turn cost) and
        ``session_usage`` (what the session has cost in all). A sub-agent has
        its own context and costs, so what carries its id is left out."""
        meta = ((update.get("_meta") or {}).get("kiro")) or {}
        if _subtask_id(update) is not None:
            return []

        kind = meta.get("kind")
        if kind == "context_usage":
            return self._set_context(meta)
        if kind == "turn_completion":
            return self._add_turn_summary(meta)
        if kind == "session_usage":
            return self._set_session_credits(meta)
        return []

    def _set_context(self, meta: JSON) -> list[JSON]:
        usage = meta.get("contextUsage") if isinstance(meta.get("contextUsage"), dict) else {}
        percentage = usage.get("usagePercentage", meta.get("usagePercentage"))
        if not _is_number(percentage):
            return []

        # Some updates carry only the percentage. What they leave out is kept
        # from the update before, until a newer one has it.
        before = self.context or {}
        threshold = usage.get("summarizationThreshold", meta.get("summarizationThreshold"))
        breakdown = meta.get("breakdown")
        context: JSON = {
            "percentage": percentage,
            "summarizationThreshold": threshold if _is_number(threshold) else before.get("summarizationThreshold"),
            "breakdown": breakdown if isinstance(breakdown, dict) else before.get("breakdown"),
        }
        if context == self.context:
            return []
        self.context = context
        return [{"change": "context", "context": context}]

    def _add_turn_summary(self, meta: JSON) -> list[JSON]:
        credits = _credits(meta.get("promptTurnSummaries"))
        elapsed = meta.get("elapsedTime")
        elapsed_ms = elapsed if _is_number(elapsed) else None
        if credits is None and elapsed_ms is None:
            return []
        return self._add_item({"kind": "turn_summary", "credits": credits, "elapsedMs": elapsed_ms})

    def _set_session_credits(self, meta: JSON) -> list[JSON]:
        credits = _credits(meta.get("credits"))
        if credits is None or credits == self.session_credits:
            return []
        self.session_credits = credits
        return [{"change": "session_credits", "credits": credits}]

    def _set_config_options(self, options: list[Any]) -> list[JSON]:
        """Replace the settings with the ones from Kiro's list that the app
        shows, in a smaller form (see ``_trim_option``)."""
        trimmed = [
            _trim_option(option)
            for option in options
            if isinstance(option, dict) and option.get("id") in CHANGEABLE_OPTIONS
        ]
        if trimmed == self.config_options:
            return []
        self.config_options = trimmed
        return [{"change": "config_options", "configOptions": trimmed}]

    def option(self, option_id: str) -> JSON | None:
        """One of the settings by its id, or None."""
        return next((o for o in self.config_options if o["id"] == option_id), None)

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

    def _append_text(self, kind: str, content: Any, subtask_id: str | None = None) -> list[JSON]:
        """Message and thought text arrives in pieces. Pieces that arrive one
        after another go into the same item. Anything in between starts a new
        one. A sub-agent's text goes into the sub-agent's item."""
        if not isinstance(content, dict) or content.get("type") != "text":
            return []

        text = content.get("text")
        if not isinstance(text, str):
            return []

        parent = self._subagents.get(subtask_id) if subtask_id else None
        if parent is not None:
            children = self.items[parent]["children"]
            if children and children[-1]["kind"] == kind:
                children[-1]["text"] += text
            else:
                children.append({"kind": kind, "text": text})
            return [self._updated(parent)]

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
        kiro = (update.get("_meta") or {}).get("kiro") or {}
        subtask_id = kiro.get("agentSubtaskId")

        item: JSON = {
            "kind": "tool",
            "toolCallId": update.get("toolCallId"),
            "title": "Tool call" if title is None else title,
            "toolName": _tool_name(update),
            "status": "pending" if status is None else status,
        }
        edit = _file_edit(raw_input)
        if isinstance(command, str):
            item["command"] = command  # shell commands are shown as such
        elif edit is not None:
            item["edit"] = edit  # file writes are shown as the file or a diff
        elif "rawInput" in update:
            item["input"] = raw_input  # other tools show their raw input

        tool_call_id = item["toolCallId"]

        # A tool call made by a sub-agent goes into the sub-agent's item.
        parent = self._subagents.get(subtask_id) if kiro.get("kind") != "agent-subtask" else None
        if parent is not None:
            children = self.items[parent]["children"]
            if isinstance(tool_call_id, str):
                self._tool_positions.setdefault(tool_call_id, (parent, len(children)))
            children.append(item)
            return [self._updated(parent)]

        if kiro.get("kind") == "agent-subtask":
            item["agentName"] = _agent_name(item["title"])
            item["children"] = []
            explanation = raw_input.get("explanation") if isinstance(raw_input, dict) else None
            if isinstance(explanation, str) and explanation.strip():
                item["explanation"] = explanation.strip()
            if isinstance(kiro.get("timestamp"), str):
                item["startedAt"] = kiro["timestamp"]
            if isinstance(subtask_id, str):
                self._subagents[subtask_id] = len(self.items)

        if isinstance(tool_call_id, str):
            self._tool_positions.setdefault(tool_call_id, (len(self.items), None))

        return self._add_item(item)

    def _update_tool_call(self, update: JSON) -> list[JSON]:
        place = self._tool_positions.get(update.get("toolCallId"))
        if place is None:
            return []

        position, child = place
        item = self.items[position]
        target = item if child is None else item["children"][child]
        fields: JSON = {}

        if update.get("status"):
            fields["status"] = update["status"]
        if update.get("title"):
            fields["title"] = update["title"]

        output = _tool_output(update)
        if output is not None:
            fields["output"] = output

        # A finished replacement says where in the file it was.
        located = _locate_edit(target.get("edit"), update, self._read_snapshot)
        if located is not None:
            fields["edit"] = {**target["edit"], **located}

        # When a sub-agent finishes, note the time, to show how long it took.
        timestamp = ((update.get("_meta") or {}).get("kiro") or {}).get("timestamp")
        finished = fields.get("status") in ("completed", "failed")
        if "children" in target and finished and isinstance(timestamp, str):
            fields["endedAt"] = timestamp

        if not fields:
            return []

        target.update(fields)
        return [self._updated(position)]

    def _updated(self, position: int) -> JSON:
        """An item_updated change with a copy of the item, children included,
        as it is now."""
        return {
            "change": "item_updated",
            "index": position,
            "item": json.loads(json.dumps(self.items[position])),
        }

    # ---- the rest --------------------------------------------------------

    def _add_item(self, item: JSON) -> list[JSON]:
        self.items.append(item)
        # The change gets its own copy. The stored item keeps changing as
        # text arrives, and the change must say what it was at this moment.
        return [{"change": "item_added", "item": json.loads(json.dumps(item))}]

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

        # Which tool call it is for, and which sub-agent asks, if one does.
        # Kiro names the sub-agent in requester.subagent. If it doesn't, the
        # tool call's place in a sub-agent's item says the same.
        tool_call_id = tool_call.get("toolCallId")
        if isinstance(tool_call_id, str):
            permission["toolCallId"] = tool_call_id

        # A file tool's request carries only its title. What it would change
        # is in the tool call that came just before it, so the prompt can show
        # that, and the user can see what they are allowing.
        tool = self._tool_item(tool_call_id)
        if tool is not None and "edit" in tool:
            permission["edit"] = dict(tool["edit"])

        # The same for a tool that fetches a web page: the address it wants.
        url = _fetch_url(tool)
        if url is not None:
            permission["url"] = url

        subagent = (data.get("requester") or {}).get("subagent") or {}
        position = self._subagents.get(subagent.get("agentSubtaskId"))
        if position is None and isinstance(tool_call_id, str):
            place = self._tool_positions.get(tool_call_id)
            if place and place[1] is not None:
                position = place[0]

        if position is not None:
            agent = self.items[position]
            permission["agentName"] = subagent.get("agentName") or agent.get("agentName")
            permission["agentToolCallId"] = agent.get("toolCallId")
        elif subagent.get("agentName"):
            permission["agentName"] = subagent["agentName"]

        self.permissions.append(permission)
        return [{"change": "permission_added", "permission": dict(permission)}]

    def _tool_item(self, tool_call_id: Any) -> JSON | None:
        """The tool call's item, in the conversation or in a sub-agent's."""
        place = self._tool_positions.get(tool_call_id)
        if place is None:
            return None
        position, child = place
        item = self.items[position]
        return item if child is None else item["children"][child]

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


def _is_number(value: Any) -> bool:
    return isinstance(value, (int, float)) and not isinstance(value, bool)


def _credits(summaries: Any) -> float | None:
    """The credits in Kiro's list of usage figures, ``[{"usage": 0.02,
    "unit": "credit"}, ...]``, added up, or None if there are none."""
    if not isinstance(summaries, list):
        return None
    amounts = [s["usage"] for s in summaries if isinstance(s, dict) and _is_number(s.get("usage"))]
    return sum(amounts) if amounts else None


def _subtask_id(update: JSON) -> str | None:
    """The agentSubtaskId Kiro puts on everything a sub-agent does."""
    value = ((update.get("_meta") or {}).get("kiro") or {}).get("agentSubtaskId")
    return value if isinstance(value, str) else None


def _agent_name(title: str) -> str:
    """Kiro titles a sub-agent's call "Sub-agent: <name>"."""
    prefix = "Sub-agent:"
    return title[len(prefix):].strip() if title.startswith(prefix) else title


# The settings the app shows and lets the user change, by Kiro's ids. Kiro has
# more (autopilot, memory and so on) that the app doesn't offer.
CHANGEABLE_OPTIONS = ("mode", "model", "effortLevel")


def _trim_option(option: JSON) -> JSON:
    """A setting with only what the app uses. Kiro's choices carry a lot more
    (the model list alone is several KB), and the whole list is sent with every
    snapshot. Choices may be in named groups, which are flattened."""
    choices: list[JSON] = []
    for choice in option.get("options") or []:
        if not isinstance(choice, dict):
            continue
        # A group holds choices of its own, under "options". A choice doesn't.
        choices.extend(choice["options"] if "options" in choice else [choice])
    return {
        "id": option["id"],
        "name": option.get("name") or option["id"],
        "currentValue": option.get("currentValue"),
        "options": [_trim_choice(choice) for choice in choices if isinstance(choice, dict)],
    }


def _trim_choice(choice: JSON) -> JSON:
    kiro = (choice.get("_meta") or {}).get("kiro") or {}
    trimmed: JSON = {"value": choice.get("value"), "name": choice.get("name") or choice.get("value")}
    if isinstance(choice.get("description"), str):
        trimmed["description"] = choice["description"]
    # What a model costs, and whether it has effort levels: for the picker.
    if isinstance(kiro.get("rateMultiplier"), (int, float)):
        trimmed["rate"] = kiro["rateMultiplier"]
    if kiro.get("hasEffort") is True:
        trimmed["hasEffort"] = True
    return trimmed


# How many lines of the file are shown before and after a replacement.
CONTEXT_LINES = 3


def _lines(text: str) -> list[str]:
    """The lines of a text. A newline at the end doesn't start another line."""
    lines = text.split("\n")
    if lines and lines[-1] == "":
        lines.pop()
    return lines


def _file_before(update: JSON, read_snapshot: Callable[[str], str | None] | None) -> str | None:
    """The file as it was before a tool changed it, or None.

    When a file tool finishes, Kiro sends an ACP ``diff`` content block with
    the whole file before and after (``oldText``, ``newText``). Before the tool
    finishes the block is empty, and a session that is loaded again doesn't
    have it. Then Kiro's saved copy of the file is used, if it can be read.
    """
    for block in update.get("content") or []:
        if isinstance(block, dict) and block.get("type") == "diff":
            if isinstance(block.get("oldText"), str) and block["oldText"]:
                return block["oldText"]

    checkpoint = ((update.get("_meta") or {}).get("kiro") or {}).get("checkpoint") or {}
    address = checkpoint.get("original")
    if read_snapshot is not None and isinstance(address, str):
        return read_snapshot(address)
    return None


def _locate_edit(
    edit: JSON | None,
    update: JSON,
    read_snapshot: Callable[[str], str | None] | None = None,
) -> JSON | None:
    """Where in its file a replacement happened, or None.

    Returns the fields to add to the edit:

    * ``startLine``: the line the replaced text starts on, from 1.
    * ``oldText``, ``newText``: whole lines. The input holds only the piece
      that was replaced, which can be the middle of a line.
    * ``before``, ``after``: the lines around the change.

    Nothing is returned if the replaced text is not in the file exactly once
    (``replace_all`` can change several places), since "where" is then unclear.
    """
    old = (edit or {}).get("oldText")
    new = (edit or {}).get("newText")
    if not old or not isinstance(new, str):
        return None

    file_text = _file_before(update, read_snapshot)
    if file_text is None or file_text.count(old) != 1:
        return None

    start = file_text.index(old)
    end = start + len(old)
    # The text before the match on its first line, and after it on its last.
    line_start = file_text.rfind("\n", 0, start) + 1
    if old.endswith("\n"):
        line_end = end
        after_start = end
    else:
        newline = file_text.find("\n", end)
        line_end = len(file_text) if newline == -1 else newline
        after_start = line_end + 1
    prefix = file_text[line_start:start]
    suffix = file_text[end:line_end]

    return {
        "startLine": file_text.count("\n", 0, line_start) + 1,
        "oldText": prefix + old + suffix,
        "newText": prefix + new + suffix,
        "before": _lines(file_text[:line_start])[-CONTEXT_LINES:],
        "after": _lines(file_text[after_start:])[:CONTEXT_LINES],
    }


def _fetch_url(tool: JSON | None) -> str | None:
    """The web address a tool call asks to fetch, from its input, or None.
    Kiro's web_fetch takes ``{"url", "mode", ...}``. Only http and https
    addresses count, so another tool's field named "url" isn't shown as one."""
    raw_input = tool.get("input") if tool else None
    url = raw_input.get("url") if isinstance(raw_input, dict) else None
    if isinstance(url, str) and re.match(r"^https?://", url):
        return url
    return None


def _file_edit(raw_input: Any) -> JSON | None:
    """What a file tool changes, from its input, or None for other tools.

    Kiro's two file tools, as their input says:

    * "Write File" ``{"path", "text"}``: the whole new file.
    * "Replace in File" ``{"path", "oldStr", "newStr", "replace_all"}``: one
      piece of text replaced with another.

    The input is used because it is the same live and when a session is
    loaded. A live call also ends with an ACP ``diff`` content block of the
    whole file, before and after, but a loaded session doesn't have it.
    """
    if not isinstance(raw_input, dict) or not isinstance(raw_input.get("path"), str):
        return None
    if isinstance(raw_input.get("text"), str):
        return {"path": raw_input["path"], "newText": raw_input["text"]}
    if isinstance(raw_input.get("oldStr"), str) and isinstance(raw_input.get("newStr"), str):
        return {
            "path": raw_input["path"],
            "oldText": raw_input["oldStr"],
            "newText": raw_input["newStr"],
        }
    return None


def _tool_output(update: JSON) -> str | None:
    """The tool's output, in the first form available:

    1. ``content``: the ACP standard field, a list of content blocks.
    2. ``rawOutput``: Kiro sends an object during a live turn
       (``{"output", "exitCode", ...}`` for commands, ``{"message"}`` for file
       tools), and a plain string when history is replayed.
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
    if isinstance(raw, dict) and isinstance(raw.get("message"), str):
        return raw["message"]
    return json.dumps(raw, indent=2, ensure_ascii=False)
