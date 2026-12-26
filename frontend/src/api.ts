// Thin wrappers around the kiro-acp server's HTTP API. See server/src/kiro_acp/api.py.

const BASE: string = import.meta.env.VITE_API_URL ?? 'http://localhost:8000'

// ACP payloads are defined by the agent and vary by tool, so they stay loosely typed.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Payload = Record<string, any>

export interface SessionInfo {
  id: string
  cwd: string
  title: string | null // Kiro sets this after the first prompt.
  updatedAt: string | null // ISO 8601 timestamp
}

// One message from GET /sessions/{id}/events.
export interface ServerEvent {
  id: number
  type: string
  data: Payload
}

// The WebSocket address of the same server, for the event stream.
export const gatewayUrl = () => `${BASE.replace(/^http/, 'ws')}/ws?v=1`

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

export const cancelTurn = (sessionId: string) =>
  post(`/sessions/${encodeURIComponent(sessionId)}/cancel`)

// Pass optionId = null to cancel the permission request. reason is the user's
// explanation when declining; Kiro passes it on to the agent.
export const resolvePermission = (permissionId: string, optionId: string | null, reason?: string) =>
  post(`/permissions/${encodeURIComponent(permissionId)}`, { optionId, reason })

interface EventHandlers {
  onEvent: (event: ServerEvent) => void
  onConnectionChange: (connected: boolean) => void
}

// Opens the SSE stream for a session and returns a function that closes it.
// If the connection drops, the browser reconnects by itself and sends the
// Last-Event-ID header, so the server resumes after the last event we received.
export function openEvents(sessionId: string, handlers: EventHandlers): () => void {
  const source = new EventSource(`${BASE}/sessions/${encodeURIComponent(sessionId)}/events`)
  source.onopen = () => handlers.onConnectionChange(true)
  source.onerror = () => handlers.onConnectionChange(false)
  source.onmessage = (message) => handlers.onEvent(JSON.parse(message.data))
  return () => source.close()
}
