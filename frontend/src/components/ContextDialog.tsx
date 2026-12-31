import { For, Show } from 'solid-js'
import type { ContextUsage } from '../chat.ts'
import { contextLevel, contextParts, formatCredits, formatPercent, formatTokens } from '../contextUsage.ts'
import ContextMeter from './ContextMeter.tsx'
import Dialog from './Dialog.tsx'

interface Props {
  context: ContextUsage
  sessionCredits: number | null
  lastTurnCredits: number | null
  onClose: () => void
}

// What fills the session's context window, and what the session has cost.
// Each part is one line. The files in a part (ContextPart.items) are not
// listed, since there can be many; they could be expanded from the part later.
export default function ContextDialog(props: Props) {
  return (
    <Dialog title="Context" onClose={props.onClose}>
      <div class="context-summary">
        <span class={['context-summary-percent', contextLevel(props.context.percentage)]}>
          {formatPercent(props.context.percentage)}
        </span>
        <span class="context-summary-text">
          of the context window is used
          <Show when={props.context.summarizationThreshold}>
            {(threshold) => <>. Kiro summarizes the conversation at {threshold()}%</>}
          </Show>
        </span>
      </div>

      <Show when={props.context.breakdown}>
        <ContextMeter context={props.context} />

        <ul class="context-parts">
          <For each={contextParts(props.context)}>
            {(item) => (
              <li class="context-part">
                <div class="context-part-line">
                  <span class={['context-swatch', `context-color-${item.key}`]} />
                  <span class="context-part-label">{item.label}</span>
                  <span class="context-part-tokens">{formatTokens(item.part.tokens)}</span>
                  <span class="context-part-percent">{formatPercent(item.part.percent)}</span>
                </div>
              </li>
            )}
          </For>
        </ul>
      </Show>

      <Show when={props.sessionCredits !== null}>
        <dl class="context-credits">
          <div class="context-credits-row">
            <dt class="context-credits-label">This session</dt>
            <dd class="context-credits-value">{formatCredits(props.sessionCredits ?? 0)} credits</dd>
          </div>
          <Show when={props.lastTurnCredits !== null}>
            <div class="context-credits-row">
              <dt class="context-credits-label">Last turn</dt>
              <dd class="context-credits-value">{formatCredits(props.lastTurnCredits ?? 0)} credits</dd>
            </div>
          </Show>
        </dl>
      </Show>
    </Dialog>
  )
}
