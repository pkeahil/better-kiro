// Turns the server's event stream into the state the UI renders.
// This file has no Solid or DOM code, so it can be tested on its own.
import type { Payload, ServerEvent } from './api.ts'

export type ToolStatus = 'pending' | 'in_progress' | 'completed' | 'failed'

export type ChatItem =
  | { kind: 'user'; id: number; text: string }
  | { kind: 'agent'; id: number; text: string }
  | { kind: 'thought'; id: number; text: string }
  | {
      kind: 'tool'
      id: number
      toolCallId: string
      title: string
      toolName: string // e.g. run_command, or the tool's kind if the name is unknown
      status: ToolStatus
      command?: string // set for shell commands
      input?: Payload // the tool's raw input, for tools that aren't shell commands
      output?: string // set when the tool finishes
    }
  | { kind: 'error'; id: number; message: string }

export interface PermissionOption {
  optionId: string
  name: string
  kind: string
}

export interface PermissionRequest {
  permissionId: string
  title: string
  options: PermissionOption[]
}

export interface ChatState {
  items: ChatItem[]
  permissions: PermissionRequest[]
  busy: boolean // true while the agent is working on a prompt
  lastId: number // id of the newest event applied so far
}

export function initialChatState(): ChatState {
  return { items: [], permissions: [], busy: false, lastId: 0 }
}

// Applies one event to the state. Meant to be called on a store draft:
//   setChat((draft) => { applyEvent(draft, event) })
export function applyEvent(state: ChatState, event: ServerEvent): void {
  // A reconnect can resend events we already have.
  if (event.id <= state.lastId) return
  state.lastId = event.id

  switch (event.type) {
    case 'user_message':
      state.items.push({ kind: 'user', id: event.id, text: event.data.text })
      break
    case 'turn_start':
      state.busy = true
      break
    case 'turn_end':
      state.busy = false
      break
    case 'error':
      state.busy = false
      state.items.push({ kind: 'error', id: event.id, message: event.data.message })
      break
    case 'update':
      applyUpdate(state, event.id, event.data)
      break
    case 'permission_request':
      state.permissions.push({
        permissionId: event.data.permissionId,
        title: event.data.toolCall?.title ?? 'The agent wants to use a tool',
        options: event.data.options ?? [],
      })
      break
    case 'permission_resolved':
      state.permissions = state.permissions.filter((p) => p.permissionId !== event.data.permissionId)
      break
  }
}

// Handles one ACP `session/update`. Kinds the UI does not show are ignored.
function applyUpdate(state: ChatState, eventId: number, update: Payload): void {
  switch (update.sessionUpdate) {
    // Only sent when an old session is resumed. Live prompts arrive as
    // `user_message` events instead.
    case 'user_message_chunk':
      appendText(state, 'user', eventId, update.content)
      break
    case 'agent_message_chunk':
      appendText(state, 'agent', eventId, update.content)
      break
    case 'agent_thought_chunk':
      appendText(state, 'thought', eventId, update.content)
      break
    case 'tool_call': {
      const command = update.rawInput?.command
      state.items.push({
        kind: 'tool',
        id: eventId,
        toolCallId: update.toolCallId,
        title: update.title ?? 'Tool call',
        toolName: toolName(update),
        status: update.status ?? 'pending',
        command: typeof command === 'string' ? command : undefined,
        input: typeof command === 'string' ? undefined : update.rawInput,
      })
      break
    }
    case 'tool_call_update': {
      const tool = state.items.find((i) => i.kind === 'tool' && i.toolCallId === update.toolCallId)
      if (tool?.kind !== 'tool') break
      if (update.status) tool.status = update.status
      if (update.title) tool.title = update.title
      const output = toolOutput(update)
      if (output !== undefined) tool.output = output
      break
    }
  }
}

// Message and thought text arrives in pieces. Pieces that arrive one after
// another go into the same item. Anything else in between starts a new item.
function appendText(
  state: ChatState,
  kind: 'user' | 'agent' | 'thought',
  eventId: number,
  content: Payload | undefined,
): void {
  if (content?.type !== 'text') return
  const last = state.items[state.items.length - 1]
  if (last?.kind === kind) {
    last.text += content.text
  } else {
    state.items.push({ kind, id: eventId, text: content.text })
  }
}

// Kiro sends no tool-name field. Its tool call ids start with the tool's name
// (`run_command_toolu_...`), but that format is undocumented and may depend on
// the model, so this falls back to the ACP `kind` (execute, read, edit, ...).
function toolName(update: Payload): string {
  const id: string = update.toolCallId ?? ''
  const match = /^([a-z][a-z0-9_]*?)_toolu_/.exec(id)
  return match?.[1] ?? update.kind ?? 'tool'
}

// The tool's output, in the first form available:
// 1. `content`: the ACP standard field, a list of content blocks.
// 2. `rawOutput`: Kiro sends an object ({output, exitCode, ...}) during a live
//    turn, and a plain string when a session's history is replayed.
function toolOutput(update: Payload): string | undefined {
  const texts = (update.content ?? [])
    .filter((block: Payload) => block.type === 'content' && block.content?.type === 'text')
    .map((block: Payload) => block.content.text as string)
  if (texts.length > 0) return texts.join('\n')

  const raw = update.rawOutput
  if (raw === undefined || raw === null) return undefined
  if (typeof raw === 'string') return raw
  if (typeof raw.output === 'string') return raw.output
  return JSON.stringify(raw, null, 2)
}
