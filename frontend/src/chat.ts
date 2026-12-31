// What a conversation looks like on the page, and how the changes the server
// sends are applied to it. The server builds the conversation from Kiro's
// events (server/src/kiro_acp/conversation.py). The page only shows it.
// This file has no Solid or DOM code, so it can be tested on its own.
import type { Payload } from './api.ts'

export type ToolStatus = 'pending' | 'in_progress' | 'completed' | 'failed'

// A sub-agent's own thinking or message, in its card.
export interface SubagentText {
  kind: 'agent' | 'thought'
  text: string
}

// What a file tool changes. oldText is set for a replacement: the piece of
// text that newText replaced. Without it, newText is the whole file.
export interface FileEdit {
  path: string
  oldText?: string
  newText: string
  // Set when a replacement finished while it was being watched (Kiro doesn't
  // send these again when a session is loaded): the line it starts on, from 1,
  // and the lines around it. oldText and newText are then whole lines.
  startLine?: number
  before?: string[]
  after?: string[]
}

export interface ToolItem {
  kind: 'tool'
  toolCallId: string
  title: string
  toolName: string // e.g. run_command, or the tool's kind if the name is unknown
  status: ToolStatus
  command?: string // set for shell commands
  edit?: FileEdit // set for file tools
  input?: Payload // the tool's raw input, for tools that aren't shell commands
  output?: string // set when the tool finishes
  // Set for a sub-agent: its name, and what it has done so far, in order.
  agentName?: string
  children?: (ToolItem | SubagentText)[]
  explanation?: string // why the agent started it, when Kiro says
  startedAt?: string // ISO timestamps, to show how long it took
  endedAt?: string
}

export type ChatItem =
  | { kind: 'user'; text: string }
  | { kind: 'agent'; text: string }
  | { kind: 'thought'; text: string }
  | ToolItem
  | { kind: 'error'; message: string }
  // The end of a turn: what it cost and how long it took. Either can be null.
  | { kind: 'turn_summary'; credits: number | null; elapsedMs: number | null }

export interface PermissionOption {
  optionId: string
  name: string
  kind: string
}

export interface PermissionRequest {
  permissionId: string
  title: string
  options: PermissionOption[]
  toolName?: string // the tool the agent wants to use, when Kiro says
  command?: string // the shell command it is about to run, when Kiro says
  edit?: FileEdit // what a file tool would write or change
  url?: string // the web page a fetch tool wants to get
  toolCallId?: string // the tool call it is for
  // Set when a sub-agent's tool call asks: the sub-agent's name and its call.
  agentName?: string
  agentToolCallId?: string
}

// A command Kiro offers in a session: one of its skills or custom agents.
// It is run by sending "/name" at the start of a prompt.
export interface KiroCommand {
  name: string
  description: string
  hint: string | null // what to type after the name, if anything
  type: string | null // "skill" or "custom-agent"
}

// The page holds only the newest part of a conversation: `items` are the
// items from position `start` to the end. Older ones are fetched as the user
// scrolls up, which lowers `start`.
export interface ChatState {
  start: number // position of items[0] in the whole conversation
  items: ChatItem[]
  permissions: PermissionRequest[]
  busy: boolean // true while the agent is working on a prompt
  commands: KiroCommand[]
  configOptions: ConfigOption[]
  context: ContextUsage | null // how full the context window is, once Kiro says
  sessionCredits: number | null // what the whole session has cost, once Kiro says
}

// One part of what fills the context window.
export interface ContextPart {
  tokens: number
  percent: number // of the whole window
  items?: { name: string; tokens: number }[] // the files, for the files parts. Not shown yet
  builtin?: { tokens: number; percent: number } // tools: Kiro's own and MCP servers'
  mcp?: { tokens: number; percent: number }
}

// How full the session's context window is. Kiro summarizes the conversation
// at summarizationThreshold. The breakdown is missing until Kiro sends one.
export interface ContextUsage {
  percentage: number // 0 to 100
  summarizationThreshold: number | null
  breakdown: Partial<Record<ContextCategory, ContextPart>> | null
}

export type ContextCategory =
  | 'contextFiles'
  | 'tools'
  | 'memory'
  | 'kiroResponses'
  | 'yourPrompts'
  | 'sessionFiles'

// One thing a setting can be: a model, an agent or an effort level.
export interface ConfigChoice {
  value: string
  name: string
  description?: string
  rate?: number // credits a model costs, relative to the others
  hasEffort?: boolean // a model that has effort levels
}

// A setting of the session that the user can change: its agent (id "mode"),
// its "model", and the "effortLevel", which only some models have.
export interface ConfigOption {
  id: string
  name: string
  currentValue: string | null
  options: ConfigChoice[]
}

export function initialChatState(): ChatState {
  return {
    start: 0,
    items: [],
    permissions: [],
    busy: false,
    commands: [],
    configOptions: [],
    context: null,
    sessionCredits: null,
  }
}

// One change to a conversation. Items are only ever added at the end or
// changed in place, so an item is named by its position in the whole
// conversation, counted from the first item.
export type Change =
  | { change: 'item_added'; item: ChatItem }
  | { change: 'text_appended'; index: number; text: string }
  | { change: 'item_updated'; index: number; item: ChatItem } // the whole item
  | { change: 'permission_added'; permission: PermissionRequest }
  | { change: 'permission_removed'; permissionId: string }
  | { change: 'busy'; busy: boolean }
  | { change: 'commands'; commands: KiroCommand[] } // the whole new list
  | { change: 'config_options'; configOptions: ConfigOption[] } // the whole new list
  | { change: 'context'; context: ContextUsage } // the whole new usage
  | { change: 'session_credits'; credits: number }

// An update to an item older than what the page holds.
export interface MissedUpdate {
  index: number
  item: ChatItem
}

// Applies the changes in order. Meant to be called on a store draft:
//   setStreams((all) => { applyChanges(all[id].chat, changes) })
//
// Returns the updates to items the page doesn't hold, so a caller that is
// fetching that part of the conversation can put them in place afterwards.
export function applyChanges(state: ChatState, changes: Change[]): MissedUpdate[] {
  const missed: MissedUpdate[] = []

  for (const change of changes) {
    switch (change.change) {
      case 'item_added':
        state.items.push(change.item)
        break

      case 'text_appended': {
        // Always the last item, which the page always holds.
        const item = state.items[change.index - state.start]
        if (item && 'text' in item) item.text += change.text
        break
      }

      case 'item_updated': {
        const local = change.index - state.start
        if (local >= 0 && local < state.items.length) state.items[local] = change.item
        else if (local < 0) missed.push({ index: change.index, item: change.item })
        break
      }

      case 'permission_added':
        state.permissions.push(change.permission)
        break

      case 'permission_removed':
        state.permissions = state.permissions.filter((p) => p.permissionId !== change.permissionId)
        break

      case 'busy':
        state.busy = change.busy
        break

      case 'commands':
        state.commands = change.commands
        break

      case 'config_options':
        state.configOptions = change.configOptions
        break

      case 'context':
        state.context = change.context
        break

      case 'session_credits':
        state.sessionCredits = change.credits
        break
    }
  }

  return missed
}

// Adds an older page in front of what the page holds. `missed` are updates
// that arrived for those items while the page was being fetched. They are
// newer than the fetched copies, so they replace them.
export function prependItems(state: ChatState, start: number, items: ChatItem[], missed: Map<number, ChatItem>): void {
  const end = start + items.length
  if (end !== state.start) return // not the page just before; can't join them up

  const page = items.map((item, i) => missed.get(start + i) ?? item)
  state.items = [...page, ...state.items]
  state.start = start
}
