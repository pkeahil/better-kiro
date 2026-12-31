// Thin wrappers around the kiro-acp server's HTTP API. See server/src/kiro_acp/api.py.

import type { ChatItem } from './chat.ts'

// Where the API is. The built app is served by the server itself, so it uses
// the address it was loaded from. During development the page comes from
// Vite's dev server (port 5173), and the API is the server on port 8000.
// VITE_API_URL overrides both.
const BASE: string =
  import.meta.env.VITE_API_URL ?? (import.meta.env.DEV ? 'http://localhost:8000' : window.location.origin)

// ACP payloads are defined by the agent and vary by tool, so they stay loosely typed.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Payload = Record<string, any>

export interface SessionInfo {
  id: string
  cwd: string
  title: string | null // Kiro sets this after the first prompt.
  updatedAt: string | null // ISO 8601 timestamp
  createdAt?: string | null
}

// The WebSocket address of the same server, for the event stream.
export const gatewayUrl = () => `${BASE.replace(/^http/, 'ws')}/ws?v=2`

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const response = await fetch(BASE + path, {
    ...init,
    headers: { 'content-type': 'application/json' },
  })
  const text = await response.text()
  const body = text ? JSON.parse(text) : undefined

  if (!response.ok) {
    const detail = body?.detail
    throw new Error(
      typeof detail === 'string' ? detail : JSON.stringify(detail ?? response.statusText),
    )
  }
  return body as T
}

const post = (path: string, body?: unknown) =>
  request<void>(path, { method: 'POST', body: body === undefined ? undefined : JSON.stringify(body) })

export const listSessions = () => request<SessionInfo[]>('/sessions')

// Which folders the sidebar shows and which sessions are hidden from it.
// Stored by the server, so every frontend sees the same view.
export interface Workspace {
  folders: string[]
  hiddenSessions: string[]
}

export const getWorkspace = () => request<Workspace>('/workspace')

// Only removes the folder from the sidebar. Its sessions stay in Kiro.
export const removeFolder = (path: string) =>
  request<Workspace>(`/workspace/folders?path=${encodeURIComponent(path)}`, { method: 'DELETE' })

// Only hides the session from the sidebar. It stays in Kiro.
export const hideSession = (sessionId: string) =>
  request<Workspace>(`/workspace/hidden-sessions/${encodeURIComponent(sessionId)}`, { method: 'PUT' })

// What /usage shows, as Kiro reports it (the _kiro/account/getUsage
// extension). Kiro doesn't document this shape, so every field is optional.
export interface Usage {
  planName?: string
  billingCycleReset?: string // a date, e.g. 2027-01-01
  usageBreakdowns?: {
    displayName?: string
    used?: number
    limit?: number
    percentage?: number
    hasLimit?: boolean
  }[]
  bonusCredits?: { name?: string; used?: number; total?: number; daysUntilExpiry?: number }[]
}

export const getUsage = () => request<Usage>('/usage')

export interface DirectoryListing {
  path: string // the listed folder, as an absolute path
  directories: string[] // names of the folders inside it
}

// Lists the folders inside `path`. Without a path, lists the server's working
// directory, which is the default for new sessions.
export const listDirectories = (path?: string) =>
  request<DirectoryListing>(path ? `/directories?path=${encodeURIComponent(path)}` : '/directories')

export const createSession = (cwd?: string) =>
  request<SessionInfo>('/sessions', { method: 'POST', body: JSON.stringify({ cwd }) })

// A stored session must be opened before it can be used. Opening it makes Kiro
// replay the conversation into the session's event stream.
export const openSession = (sessionId: string) =>
  post(`/sessions/${encodeURIComponent(sessionId)}/open`)

export const sendPrompt = (sessionId: string, text: string) =>
  post(`/sessions/${encodeURIComponent(sessionId)}/prompt`, { text })

// The items just before position `before`, for scrolling up in a long
// conversation. `start` is the position of the first item returned.
export const listOlderItems = (sessionId: string, before: number, limit = 100) =>
  request<{ start: number; items: ChatItem[] }>(
    `/sessions/${encodeURIComponent(sessionId)}/items?before=${before}&limit=${limit}`,
  )

// Changes the session's model, agent ("mode") or "effortLevel". The new
// settings arrive over the WebSocket, like any other change.
export const setConfigOption = (sessionId: string, optionId: string, value: string) =>
  request<void>(`/sessions/${encodeURIComponent(sessionId)}/config/${encodeURIComponent(optionId)}`, {
    method: 'PUT',
    body: JSON.stringify({ value }),
  })

export const cancelTurn = (sessionId: string) =>
  post(`/sessions/${encodeURIComponent(sessionId)}/cancel`)

// Pass optionId = null to cancel the permission request. reason is the user's
// explanation when declining; Kiro passes it on to the agent.
export const resolvePermission = (permissionId: string, optionId: string | null, reason?: string) =>
  post(`/permissions/${encodeURIComponent(permissionId)}`, { optionId, reason })
