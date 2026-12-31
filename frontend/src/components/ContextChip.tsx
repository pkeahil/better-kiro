import { Show } from 'solid-js'
import type { ContextUsage } from '../chat.ts'
import { contextLevel, formatCredits, formatPercent } from '../contextUsage.ts'

interface Props {
  context: ContextUsage
  sessionCredits: number | null
  onClick: () => void
}

// In the chat header: how full the context window is, colored by how close it
// is to being summarized, and what the session has cost so far. It opens the
// details.
export default function ContextChip(props: Props) {
  const level = () => contextLevel(props.context.percentage)

  return (
    <button
      class={['context-chip', level()]}
      title="How much of the context window this session uses, and what it has cost. Click for details"
      onClick={() => props.onClick()}
    >
      <span class="context-chip-dot" aria-hidden="true" />
      <span class="context-chip-percent">{formatPercent(props.context.percentage)}</span>
      <Show when={props.sessionCredits !== null}>
        <span class="context-chip-credits">{formatCredits(props.sessionCredits ?? 0)} credits</span>
      </Show>
    </button>
  )
}
