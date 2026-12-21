import { createSignal, For, onSettled } from 'solid-js'
import type { SessionInfo } from '../api.ts'
import { fullDate, timeAgo } from '../time.ts'

interface Props {
  sessions: SessionInfo[]
  currentId: string | null
  onSelect: (id: string) => void
  onNewSession: () => void
}

function folderName(path: string): string {
  return path.split('/').pop() || path
}

// The sidebar: a button to start a new session and the list of existing sessions.
export default function SessionList(props: Props) {
  // Re-render the "time ago" labels every minute.
  const [now, setNow] = createSignal(Date.now())
  onSettled(() => {
    const timer = setInterval(() => setNow(Date.now()), 60_000)
    return () => clearInterval(timer)
  })

  return (
    <aside class="sidebar">
      <h1 class="sidebar-title">Better Kiro</h1>
      <button class="new-session-button" onClick={() => props.onNewSession()}>
        New session
      </button>
      <ul class="session-list">
        <For each={props.sessions}>
          {(session) => (
            <li
              class={['session-list-item', { active: session.id === props.currentId }]}
              title={session.cwd}
              onClick={() => props.onSelect(session.id)}
            >
              <span class="session-list-item-name">{session.title ?? 'New session'}</span>
              <span class="session-list-item-time" title={fullDate(session.updatedAt)}>
                {timeAgo(session.updatedAt, now())}
              </span>
              <span class="session-list-item-folder">{folderName(session.cwd)}</span>
            </li>
          )}
        </For>
      </ul>
    </aside>
  )
}
