import { For } from 'solid-js'
import type { ConfigChoice, ConfigOption } from '../chat.ts'
import { rateLabel } from '../configOptions.ts'

interface Props {
  option: ConfigOption
  disabled: boolean
  disabledReason: string // shown as a tooltip while it is disabled
  onChange: (value: string) => void
}

// A choice as the list shows it: its name, and for a model, what it costs and
// whether it has effort levels.
function choiceLabel(choice: ConfigChoice): string {
  const details = [
    ...(choice.rate !== undefined ? [`${rateLabel(choice.rate)} credits`] : []),
    ...(choice.hasEffort ? ['effort'] : []),
  ]
  return details.length > 0 ? `${choice.name}  ·  ${details.join(', ')}` : choice.name
}

// A setting of the session, with a list to change it. The change is made by the
// parent; the list always shows what the session has. It is a field of a
// <dl>, like the ones in SessionInfoDialog.
export default function ConfigSelect(props: Props) {
  return (
    <div class="session-info-field">
      <dt class="session-info-label">
        <label for={`config-${props.option.id}`}>{props.option.name}</label>
      </dt>
      <dd class="session-info-select">
        <select
          id={`config-${props.option.id}`}
          class="config-select"
          value={props.option.currentValue ?? ''}
          disabled={props.disabled}
          title={props.disabled ? props.disabledReason : undefined}
          onChange={(event) => props.onChange(event.currentTarget.value)}
        >
          <For each={props.option.options}>
            {(choice) => <option value={choice.value}>{choiceLabel(choice)}</option>}
          </For>
        </select>
      </dd>
    </div>
  )
}
