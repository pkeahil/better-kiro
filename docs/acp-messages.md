# kiro-acp message reference

These messages were captured from `kiro-cli acp --agent-engine=v3` (Kiro CLI 3.12.1) on 2026-12-18. Long messages are trimmed, and `...` marks where something was cut.

## Sources

- ACP spec (the standard): https://agentclientprotocol.com
  - Initialization: https://agentclientprotocol.com/protocol/v1/initialization
  - Session setup: https://agentclientprotocol.com/protocol/v1/session-setup
  - Prompt turn and `session/update` types: https://agentclientprotocol.com/protocol/prompt-turn
  - Tool calls and permissions: https://agentclientprotocol.com/protocol/v1/tool-calls
  - Full schema: https://agentclientprotocol.com/protocol/v1/schema
- Kiro's ACP page: https://kiro.dev/docs/cli/acp.md
- Kiro V3 client migration guide (Kiro-specific methods and `_meta.kiro` fields): https://kiro.dev/docs/cli/v3/acp-migration.md
- JSON-RPC 2.0 spec: https://www.jsonrpc.org/specification

## Transport

- Spawn `kiro-cli acp --agent-engine=v3` as a child process.
- Write requests to its stdin and read messages from its stdout. Each message is one JSON object on one line, ending in `\n`.
- stderr is logs only. Don't parse it as protocol.
- Closing stdin ends the process.

## Message kinds

You tell them apart by which keys are present:

| Has `method` | Has `id` | Kind                     | What you do                          |
| ------------ | -------- | ------------------------ | ------------------------------------ |
| no           | yes      | Response to your request | Match it to your request by `id`.    |
| yes          | no       | Notification             | Handle it or ignore it. Never reply. |
| yes          | yes      | Request from the agent   | You must reply with the same `id`.   |

## 1. `initialize` (you → agent)

Request:

```json
{
  "jsonrpc": " 2.0",
  "id": 0,
  "method": "initialize",
  "params": {
    "protocolVersion": 1,
    "clientCapabilities": {},
    "clientInfo": {
      "name": "my-client",
      "version": "0.1"
    }
  }
}
```

`clientCapabilities: {}` tells the agent you can't read files or run terminals for it. It then uses its own built-in tools.

Response, trimmed:

```json
{
  "jsonrpc": "2.0",
  "id": 0,
  "result": {
    "protocolVersion": 1,
    "agentCapabilities": {
      "loadSession": true,
      "promptCapabilities": {
        "image": true,
        "embeddedContext": true
      },
      "sessionCapabilities": {
        "list": {},
        "close": {},
        "delete": {},
        "fork": {}
      },
      "_meta": {
        "kiro": {
          "extensionMethods": ["_kiro/knowledge", "..."]
        }
      }
    },
    "authMethods": [],
    "agentInfo": {
      "name": "Kiro CLI Agent",
      "title": "Kiro CLI Agent",
      "version": "3.12.1"
    }
  }
}
```

An empty `authMethods` list means you're logged in.

## 2. `session/new` (you → agent)

Request:

```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "method": "session/new",
  "params": { "cwd": "/absolute/path", "mcpServers": [] }
}
```

Response, trimmed. Kiro adds a lot of `_meta`. The field you need is `sessionId`:

```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "result": { "sessionId": "sess_abc123", "_meta": {} }
}
```

Kiro sends a burst of notifications around this response. Some arrive before it, so your read loop has to skip anything that isn't the response to `id: 1`.

## 3. `session/prompt` (you → agent)

Request. The field is `prompt`, as in the ACP spec. The Kiro docs show `content`, but `prompt` is what this server accepted:

```json
{
  "jsonrpc": "2.0",
  "id": 2,
  "method": "session/prompt",
  "params": {
    "sessionId": "sess_abc123",
    "prompt": [{ "type": "text", "text": "Reply with exactly: hello there" }]
  }
}
```

Many notifications follow. The response comes **last** and ends the turn:

```json
{
  "jsonrpc": "2.0",
  "id": 2,
  "result": { "stopReason": "end_turn" }
}
```

Other `stopReason` values in the spec are `max_tokens`, `max_turn_requests`, `refusal` and `cancelled`.

## 4. `session/update` (agent → you, notification)

The envelope is always the same. Branch on `params.update.sessionUpdate`:

```json
{
  "jsonrpc": "2.0",
  "method": "session/update",
  "params": {
    "sessionId": "sess_...",
    "update": { "sessionUpdate": "<kind>" }
  }
}
```

### `agent_message_chunk`: the reply text

The reply streams in pieces. Print each piece as it arrives.

```json
{
  "sessionUpdate": "agent_message_chunk",
  "content": { "type": "text", "text": "hello there" },
  "_meta": {}
}

```

### `agent_thought_chunk`: reasoning text

It has the same shape as `agent_message_chunk`.

### `tool_call` and `tool_call_update`: the agent uses a tool

These follow the spec (https://agentclientprotocol.com/protocol/v1/tool-calls). The fields that matter are `toolCallId`, `title`, `kind` and `status` (`pending`, `in_progress`, `completed` or `failed`):

```json
{
  "sessionUpdate": "tool_call",
  "toolCallId": "call_1",
  "title": "Running ls",
  "kind": "execute",
  "status": "pending"
}

{
  "sessionUpdate": "tool_call_update",
  "toolCallId": "call_1",
  "status": "completed"
}

```

This capture's prompt didn't use any tools, so these two examples are written from the spec rather than captured.

### Other update kinds Kiro sends

You can ignore these at first:

- `session_info_update`: Kiro puts the details in `_meta.kiro.kind`. Values seen in this capture were `turn_start`, `turn_end`, `turn_completion` (credits used), `context_usage`, `focus_update` and `user_message_id_assigned`.
- `available_commands_update`: the slash commands available.
- `config_option_update`: the available modes and models.

## 5. Kiro-only notifications (`_kiro/...`)

These all have a method beginning with `_kiro/` and no `id`. Seen in this capture: `_kiro/memory/syncStatus`, `_kiro/governance/state`, `_kiro/mcp/status`, `_kiro/sandbox/status`, `_kiro/tools/didChange`, `_kiro/sessions/changed`, `_kiro/steering/documents_changed`, `_kiro/powers/items_changed` and `_kiro/progressive_context/items_changed`. You can ignore all of them.

## 6. `session/request_permission` (agent → you, request; you must reply)

Request. This example is from the Kiro migration guide, not captured:

```json
{
  "jsonrpc": "2.0",
  "id": 5,
  "method": "session/request_permission",
  "params": {
    "sessionId": "sess_...",
    "toolCall": {
      "toolCallId": "call-1",
      "title": "Run tests",
      "status": "pending"
    },
    "options": [
      { "optionId": "accept", "name": "Allow", "kind": "allow_once" },
      {
        "optionId": "always-accept",
        "name": "Always allow",
        "kind": "allow_always"
      },
      { "optionId": "reject", "name": "Deny", "kind": "reject_once" },
      {
        "optionId": "always-reject",
        "name": "Always deny",
        "kind": "reject_always"
      }
    ]
  }
}
```

Your reply uses the same `id` and one of the `optionId`s the agent offered:

```json
{
  "jsonrpc": "2.0",
  "id": 5,
  "result": { "outcome": { "outcome": "selected", "optionId": "accept" } }
}
```

## 7. Replying to agent requests you don't support

Send an error with the same `id`. If you don't reply at all, the agent waits forever:

```json
{
  "jsonrpc": "2.0",
  "id": 7,
  "error": { "code": -32601, "message": "Method not found" }
}
```

## The order of a session

```
you    initialize      id=0  ->  response id=0
you    session/new     id=1  ->  (notifications...) response id=1  {sessionId}
you    session/prompt  id=2  ->  session/update notifications (text, tools)
                                 maybe session/request_permission  <- you reply
                                 response id=2  {stopReason}
you    session/prompt  id=3  ->  ... same again, same sessionId
```
