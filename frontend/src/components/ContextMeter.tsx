import { For, Show } from 'solid-js'
import type { ContextUsage } from '../chat.ts'
import { contextParts, formatPercent } from '../contextUsage.ts'

// The context window as a bar, one colored section for each part that fills
// it, and a mark where Kiro summarizes the conversation. The sections are to
// scale, so a window that is nearly empty looks it.
export default function ContextMeter(props: { context: ContextUsage }) {
  return (
    <div
      class="context-meter"
      role="img"
      aria-label={`${formatPercent(props.context.percentage)} of the context window is used`}
    >
      <For each={contextParts(props.context)}>
        {(item) => (
          <div
            class={['context-meter-section', `context-color-${item.key}`]}
            style={{ width: `${Math.min(100, item.part.percent)}%` }}
          />
        )}
      </For>
      <Show when={props.context.summarizationThreshold}>
        {(threshold) => <div class="context-meter-threshold" style={{ left: `${threshold()}%` }} />}
      </Show>
    </div>
  )
}
