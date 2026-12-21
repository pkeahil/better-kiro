import { createSignal, For } from 'solid-js'
import type { SessionInfo } from '../api.ts'

interface Props {
  sessions: SessionInfo[]
  currentId: string | null
  onSelect: (id: string) => void
  // cwd is undefined when the user left the field empty.
  onCreate: (cwd: string | undefined) => void
}

function folderName(path: string): string {
  return path.split('/').pop() || path
}

// The sidebar: a form to start a new session and the list of existing sessions.
export default function SessionList(props: Props) {
  const [cwd, setCwd] = createSignal('')

  return (
    <aside class="sidebar">
      <h1 class="sidebar-title">Better Kiro</h1>
      <form
        class="new-session-form"
        onSubmit={(e) => {
          e.preventDefault()
          props.onCreate(cwd().trim() || undefined)
        }}
      >
        <input
          class="new-session-input"
          placeholder="Working directory (optional)"
          value={cwd()}
          onInput={(e) => setCwd(e.currentTarget.value)}
        />
        <button class="new-session-button" type="submit">
          New session
        </button>
      </form>
      <ul class="session-list">
        <For each={props.sessions}>
          {(session) => (
            <li
              class={['session-list-item', { active: session.id === props.currentId }]}
              title={session.cwd}
              onClick={() => props.onSelect(session.id)}
            >
              <span class="session-list-item-name">{session.title ?? 'New session'}</span>
              <small class="session-list-item-folder">{folderName(session.cwd)}</small>
            </li>
          )}
        </For>
      </ul>
    </aside>
  )
}
