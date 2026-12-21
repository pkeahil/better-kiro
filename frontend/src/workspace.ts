// Groups sessions under the workspace's folders for the sidebar. No Solid or
// DOM code, so it can be tested on its own.
import type { SessionInfo, Workspace } from './api.ts'

export interface FolderGroup {
  folder: string // full path, exactly as stored in the workspace
  name: string // last part of the path, for display
  sessions: SessionInfo[] // visible sessions in this folder, newest first
}

export function folderName(path: string): string {
  return path.split('/').filter(Boolean).pop() ?? path
}

const activity = (session: SessionInfo) => (session.updatedAt ? Date.parse(session.updatedAt) || 0 : 0)

// One group per workspace folder, in the workspace's order. A session belongs
// to a folder when its cwd is exactly that path (the server normalizes both
// the same way). Hidden sessions and sessions outside the workspace's folders
// are left out.
export function groupSessions(sessions: SessionInfo[], workspace: Workspace): FolderGroup[] {
  const hidden = new Set(workspace.hiddenSessions)
  const groups = new Map<string, FolderGroup>(
    workspace.folders.map((folder) => [folder, { folder, name: folderName(folder), sessions: [] }]),
  )

  for (const session of sessions) {
    if (!hidden.has(session.id)) groups.get(session.cwd)?.sessions.push(session)
  }
  for (const group of groups.values()) group.sessions.sort((a, b) => activity(b) - activity(a))

  return [...groups.values()]
}
