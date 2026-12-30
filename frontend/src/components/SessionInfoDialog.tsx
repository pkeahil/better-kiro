import { For, Show } from 'solid-js'
import type { SessionInfo } from '../api.ts'
import { fullDate } from '../time.ts'
import CopyButton from './CopyButton.tsx'
import Dialog from './Dialog.tsx'

interface Props {
  sessionId: string
  // The session as the sidebar lists it. Missing if the list hasn't loaded it.
  session: SessionInfo | undefined
  onClose: () => void
}

interface Row {
  label: string
  value: string
  code?: boolean // shown in a monospace font, and can be copied
}

// Details about one session: what it is called, where it lives, when it was
// made, and commands to continue or look inside it from a terminal.
export default function SessionInfoDialog(props: Props) {
  // Kiro keeps each session's messages in a folder named for it, inside a
  // folder it names itself, so the first one is matched with a *.
  const rows = (): Row[] => {
    const session = props.session
    const rows: Row[] = [
      { label: 'Title', value: session?.title ?? 'Not named yet' },
      { label: 'Session ID', value: props.sessionId, code: true },
    ]
    if (session) rows.push({ label: 'Folder', value: session.cwd, code: true })
    if (session?.createdAt) rows.push({ label: 'Created', value: fullDate(session.createdAt) })
    if (session?.updatedAt) rows.push({ label: 'Last active', value: fullDate(session.updatedAt) })
    rows.push(
      { label: 'Continue in a terminal', value: `kiro-cli chat --resume-id ${props.sessionId}`, code: true },
      {
        label: 'Look at its stored messages',
        value: `jq -c .payload ~/.kiro/sessions/*/${props.sessionId}/messages.jsonl | less`,
        code: true,
      },
    )
    return rows
  }

  return (
    <Dialog title="Session" onClose={props.onClose}>
      <dl class="session-info-list">
        <For each={rows()}>
          {(row) => (
            <div class="session-info-row">
              <dt class="session-info-label">{row.label}</dt>
              <dd class="session-info-value">
                <span class={row.code ? 'session-info-code' : 'session-info-text'}>{row.value}</span>
                <Show when={row.code}>
                  <CopyButton text={row.value} label={`Copy ${row.label.toLowerCase()}`} />
                </Show>
              </dd>
            </div>
          )}
        </For>
      </dl>
    </Dialog>
  )
}
