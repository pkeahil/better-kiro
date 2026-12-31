import { For, Show } from 'solid-js'
import type { SessionInfo } from '../api.ts'
import type { ConfigOption } from '../chat.ts'
import { optionOf } from '../configOptions.ts'
import { fullDate } from '../time.ts'
import ConfigSelect from './ConfigSelect.tsx'
import CopyButton from './CopyButton.tsx'
import Dialog from './Dialog.tsx'

interface Props {
  sessionId: string
  // The session as the sidebar lists it. Missing if the list hasn't loaded it.
  session: SessionInfo | undefined
  configOptions: ConfigOption[]
  // True while the agent works. The settings can't be changed then.
  busy: boolean
  onChange: (optionId: string, value: string) => void
  onClose: () => void
}

interface Field {
  label: string
  value: string
}

// One field: a small label, and its value below it.
function InfoField(props: { field: Field }) {
  return (
    <div class="session-info-field">
      <dt class="session-info-label">{props.field.label}</dt>
      <dd class="session-info-text">{props.field.value}</dd>
    </div>
  )
}

// A value you might paste into a terminal, with a button to copy it.
function InfoCode(props: { field: Field }) {
  return (
    <div class="session-info-field">
      <dt class="session-info-label">{props.field.label}</dt>
      <dd class="session-info-code-row">
        <span class="session-info-code">{props.field.value}</span>
        <CopyButton text={props.field.value} label={`Copy ${props.field.label.toLowerCase()}`} />
      </dd>
    </div>
  )
}

// Details about one session: what it is called, when it was made and last
// used, what it runs on (and lists to change that), where it lives, and
// commands to continue it or look inside it from a terminal.
export default function SessionInfoDialog(props: Props) {
  const session = () => props.session

  // Fields that sit side by side, as one row each. A field is left out when
  // its value isn't known.
  const times = (): Field[] => {
    const created = session()?.createdAt
    const updated = session()?.updatedAt
    return [
      ...(created ? [{ label: 'Created', value: fullDate(created) }] : []),
      ...(updated ? [{ label: 'Last active', value: fullDate(updated) }] : []),
    ]
  }
  // The model, the agent and, for a model that has them, the effort levels.
  const settings = (): ConfigOption[] =>
    ['model', 'mode', 'effortLevel'].flatMap((id) => optionOf(props.configOptions, id) ?? [])
  const where = (): Field[] => [
    { label: 'Session ID', value: props.sessionId },
    ...(session() ? [{ label: 'Folder', value: session()!.cwd }] : []),
  ]
  // Kiro keeps each session's messages in a folder named for it, inside a
  // folder it names itself, so the first one is matched with a *.
  const commands = (): Field[] => [
    { label: 'Continue in a terminal', value: `kiro-cli chat --resume-id ${props.sessionId}` },
    {
      label: 'Look at its stored messages',
      value: `jq -c .payload ~/.kiro/sessions/*/${props.sessionId}/messages.jsonl | less`,
    },
  ]

  return (
    <Dialog title="Session" onClose={props.onClose}>
      <dl class="session-info-list">
        <div class="session-info-group">
          <InfoField field={{ label: 'Title', value: session()?.title ?? 'Not named yet' }} />
        </div>

        <Show when={times().length > 0}>
          <div class="session-info-group session-info-columns">
            <For each={times()}>{(field) => <InfoField field={field} />}</For>
          </div>
        </Show>

        <Show when={settings().length > 0}>
          <div class="session-info-group session-info-columns">
            <For each={settings()}>
              {(option) => (
                <ConfigSelect
                  option={option}
                  disabled={props.busy}
                  disabledReason="Wait for the current turn to finish"
                  onChange={(value) => props.onChange(option.id, value)}
                />
              )}
            </For>
          </div>
        </Show>

        <div class="session-info-group">
          <For each={where()}>{(field) => <InfoCode field={field} />}</For>
        </div>

        <div class="session-info-group">
          <For each={commands()}>{(field) => <InfoCode field={field} />}</For>
        </div>
      </dl>
    </Dialog>
  )
}
