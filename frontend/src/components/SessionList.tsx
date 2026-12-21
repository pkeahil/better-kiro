import { createMemo, createSignal, For, onSettled, Show } from 'solid-js'
import type { SessionInfo, Workspace } from '../api.ts'
import { groupSessions } from '../workspace.ts'
import FolderGroup from './FolderGroup.tsx'

interface Props {
  sessions: SessionInfo[]
  workspace: Workspace
  currentId: string | null
  onSelect: (id: string) => void
  onHideSession: (id: string) => void
  // folder is undefined for the global buttons.
  onNewSession: (folder?: string) => void
  onOpenSession: (folder?: string) => void
  onRemoveFolder: (folder: string) => void
}

// Which folders are collapsed is a display preference of this browser, so it
// is kept in localStorage, not in the shared workspace file.
const COLLAPSED_KEY = 'collapsedFolders'

function savedCollapsed(): Set<string> {
  try {
    return new Set(JSON.parse(localStorage.getItem(COLLAPSED_KEY) ?? '[]'))
  } catch {
    return new Set()
  }
}

// The sidebar: buttons to start or open a session, then one group per folder.
export default function SessionList(props: Props) {
  const [collapsed, setCollapsed] = createSignal(savedCollapsed())

  // Re-render the "time ago" labels every minute.
  const [now, setNow] = createSignal(Date.now())
  onSettled(() => {
    const timer = setInterval(() => setNow(Date.now()), 60_000)
    return () => clearInterval(timer)
  })

  const groups = createMemo(() => groupSessions(props.sessions, props.workspace))

  const toggle = (folder: string) => {
    const next = new Set(collapsed())
    if (next.has(folder)) next.delete(folder)
    else next.add(folder)
    setCollapsed(next)
    localStorage.setItem(COLLAPSED_KEY, JSON.stringify([...next]))
  }

  return (
    <aside class="sidebar">
      <h1 class="sidebar-title">Better Kiro</h1>
      <div class="sidebar-actions">
        <button class="new-session-button" onClick={() => props.onNewSession()}>
          New session
        </button>
        <button class="open-session-button" onClick={() => props.onOpenSession()}>
          Open…
        </button>
      </div>

      <Show
        when={groups().length > 0}
        fallback={<p class="sidebar-empty">No folders yet. Start or open a session to add one.</p>}
      >
        <ul class="folder-list">
          {/* Keyed by path, so a folder keeps its component when the list changes. */}
          <For each={groups()} keyed={(group) => group.folder}>
            {(group) => (
              <FolderGroup
                group={group()}
                collapsed={collapsed().has(group().folder)}
                currentId={props.currentId}
                now={now()}
                onToggle={() => toggle(group().folder)}
                onSelectSession={props.onSelect}
                onHideSession={props.onHideSession}
                onNewSession={() => props.onNewSession(group().folder)}
                onOpenSession={() => props.onOpenSession(group().folder)}
                onRemove={() => props.onRemoveFolder(group().folder)}
              />
            )}
          </For>
        </ul>
      </Show>
    </aside>
  )
}
