// What a conversation looks like on the page, and how the changes the server
// sends are applied to it. The server builds the conversation from Kiro's
// events (server/src/kiro_acp/conversation.py). The page only shows it.
// This file has no Solid or DOM code, so it can be tested on its own.
import type { Payload } from './api.ts'

export type ToolStatus = 'pending' | 'in_progress' | 'completed' | 'failed'

export interface ToolItem {
  kind: 'tool'
  toolCallId: string
  title: string
  toolName: string // e.g. run_command, or the tool's kind if the name is unknown
  status: ToolStatus
  command?: string // set for shell commands
  input?: Payload // the tool's raw input, for tools that aren't shell commands
  output?: string // set when the tool finishes
}

export type ChatItem =
  | { kind: 'user'; text: string }
  | { kind: 'agent'; text: string }
  | { kind: 'thought'; text: string }
  | ToolItem
  | { kind: 'error'; message: string }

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
}

export interface ChatState {
  items: ChatItem[]
  permissions: PermissionRequest[]
  busy: boolean // true while the agent is working on a prompt
}

export function initialChatState(): ChatState {
  return { items: [], permissions: [], busy: false }
}

// One change to a conversation. Items are only ever added at the end or
// changed in place, so an item is named by its position in the list.
export type Change =
  | { change: 'item_added'; item: ChatItem }
  | { change: 'text_appended'; index: number; text: string }
  | { change: 'item_updated'; index: number; fields: Partial<ToolItem> }
  | { change: 'permission_added'; permission: PermissionRequest }
  | { change: 'permission_removed'; permissionId: string }
  | { change: 'busy'; busy: boolean }

// Applies the changes in order. Meant to be called on a store draft:
//   setStreams((all) => { applyChanges(all[id].chat, changes) })
export function applyChanges(state: ChatState, changes: Change[]): void {
  for (const change of changes) {
    switch (change.change) {
      case 'item_added':
        state.items.push(change.item)
        break

      case 'text_appended': {
        const item = state.items[change.index]
        if (item && 'text' in item) item.text += change.text
        break
      }

      case 'item_updated': {
        const item = state.items[change.index]
        if (item) {
          for (const [key, value] of Object.entries(change.fields)) {
            ;(item as unknown as Record<string, unknown>)[key] = value
          }
        }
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
    }
  }
}
