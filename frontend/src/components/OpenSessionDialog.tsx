import { createMemo, createSignal, For, onSettled, Show } from 'solid-js'
import type { SessionInfo } from '../api.ts'
import { fullDate, timeAgo } from '../time.ts'
import { folderName } from '../workspace.ts'
import Dialog from './Dialog.tsx'

interface Props {
  // Only list sessions in this folder. Without it, every session is listed.
  folder?: string
  sessions: SessionInfo[] // every session Kiro has
  hiddenSessions: string[]
  // Opens the session. Throws if it fails; the error is shown in the dialog.
  onOpen: (sessionId: string) => Promise<void>
  onClose: () => void
}

const MAX_SHOWN = 200

// Lists sessions, including hidden ones, so any of them can be opened.
// Opening a session puts it (and its folder) back in the sidebar.
//
// Type to filter by title or path. Up and Down move the highlight, Enter
// opens the highlighted session.
export default function OpenSessionDialog(props: Props) {
  const [filter, setFilter] = createSignal('')
  const [highlighted, setHighlighted] = createSignal(0)
  const [error, setError] = createSignal<string | null>(null)
  let filterEl: HTMLInputElement | undefined
  let listEl: HTMLUListElement | undefined

  onSettled(() => {
    filterEl?.focus()
  })

  const hidden = createMemo(() => new Set(props.hiddenSessions))

  const matches = createMemo(() => {
    const text = filter().trim().toLowerCase()
    return props.sessions
      .filter((session) => !props.folder || session.cwd === props.folder)
      .filter((session) => !text || `${session.title ?? ''} ${session.cwd}`.toLowerCase().includes(text))
      .sort((a, b) => (b.updatedAt ?? '').localeCompare(a.updatedAt ?? ''))
      .slice(0, MAX_SHOWN)
  })

  const open = async (session: SessionInfo | undefined) => {
    if (!session) return
    setError(null)
    try {
      await props.onOpen(session.id)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    }
  }

  const moveHighlight = (step: number) => {
    const count = matches().length
    if (count === 0) return
    setHighlighted((index) => (index + step + count) % count)
    requestAnimationFrame(() => listEl?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' }))
  }

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      moveHighlight(event.key === 'ArrowDown' ? 1 : -1)
    } else if (event.key === 'Enter') {
      event.preventDefault()
      open(matches()[highlighted()])
    }
  }

  return (
    <Dialog title={props.folder ? `Open session in ${folderName(props.folder)}` : 'Open session'} onClose={props.onClose}>
      <input
        class="open-session-filter-input"
        placeholder={props.folder ? 'Filter by title' : 'Filter by title or folder'}
        role="combobox"
        aria-expanded="true"
        aria-controls="open-session-list"
        aria-activedescendant={matches().length ? `open-session-${highlighted()}` : undefined}
        value={filter()}
        onInput={(e) => {
          setFilter(e.currentTarget.value)
          setHighlighted(0)
        }}
        onKeyDown={onKeyDown}
        ref={(el) => (filterEl = el)}
      />

      <Show
        when={matches().length > 0}
        fallback={<p class="open-session-empty">{filter() ? 'No sessions match.' : 'No sessions yet.'}</p>}
      >
        <ul class="open-session-list" id="open-session-list" role="listbox" ref={(el) => (listEl = el)}>
          <For each={matches()}>
            {(session, index) => (
              <li
                id={`open-session-${index()}`}
                class={['open-session-item', { highlighted: index() === highlighted() }]}
                role="option"
                aria-selected={index() === highlighted() ? 'true' : 'false'}
                title={session.cwd}
                onMouseEnter={() => setHighlighted(index())}
                onClick={() => open(session)}
              >
                <span class="open-session-item-title">{session.title ?? 'New session'}</span>
                <Show when={hidden().has(session.id)}>
                  <span class="open-session-item-hidden">Hidden</span>
                </Show>
                <Show when={!props.folder}>
                  <span class="open-session-item-folder">{folderName(session.cwd)}</span>
                </Show>
                <span class="open-session-item-time" title={fullDate(session.updatedAt)}>
                  {timeAgo(session.updatedAt, Date.now())}
                </span>
              </li>
            )}
          </For>
        </ul>
      </Show>

      <Show when={error()}>
        <p class="open-session-error">{error()}</p>
      </Show>

      <div class="open-session-actions">
        <button class="open-session-cancel-button" type="button" onClick={() => props.onClose()}>
          Cancel
        </button>
      </div>
    </Dialog>
  )
}
