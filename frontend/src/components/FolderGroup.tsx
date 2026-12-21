import { For, Show } from 'solid-js'
import type { FolderGroup as FolderGroupData } from '../workspace.ts'
import { ChevronIcon, CloseIcon, ListIcon, PlusIcon } from './icons.tsx'
import SessionRow from './SessionRow.tsx'

interface Props {
  group: FolderGroupData
  collapsed: boolean
  currentId: string | null
  now: number
  onToggle: () => void
  onSelectSession: (id: string) => void
  onHideSession: (id: string) => void
  onNewSession: () => void
  onOpenSession: () => void
  onRemove: () => void
}

// A folder in the sidebar: a header that collapses it, buttons that appear on
// hover (new session, open a session, remove the folder), and its sessions.
export default function FolderGroup(props: Props) {
  return (
    <li class={['folder-group', { collapsed: props.collapsed }]}>
      <div class="folder-group-header" title={props.group.folder}>
        <button class="folder-group-toggle" aria-expanded={props.collapsed ? 'false' : 'true'} onClick={() => props.onToggle()}>
          <span class="folder-group-chevron">
            <ChevronIcon />
          </span>
          <span class="folder-group-name">{props.group.name}</span>
        </button>
        <span class="folder-group-actions">
          <button class="folder-group-action-button" aria-label="New session here" title="New session here" onClick={() => props.onNewSession()}>
            <PlusIcon />
          </button>
          <button
            class="folder-group-action-button"
            aria-label="Open a session from this folder"
            title="Open a session from this folder"
            onClick={() => props.onOpenSession()}
          >
            <ListIcon />
          </button>
          <button
            class="folder-group-action-button"
            aria-label="Remove folder from sidebar"
            title="Remove folder from sidebar (sessions stay in Kiro)"
            onClick={() => props.onRemove()}
          >
            <CloseIcon />
          </button>
        </span>
      </div>

      <Show when={!props.collapsed}>
        <Show when={props.group.sessions.length > 0} fallback={<p class="folder-group-empty">No sessions shown</p>}>
          <ul class="folder-group-sessions">
            <For each={props.group.sessions}>
              {(session) => (
                <SessionRow
                  session={session}
                  active={session.id === props.currentId}
                  now={props.now}
                  onSelect={() => props.onSelectSession(session.id)}
                  onHide={() => props.onHideSession(session.id)}
                />
              )}
            </For>
          </ul>
        </Show>
      </Show>
    </li>
  )
}
