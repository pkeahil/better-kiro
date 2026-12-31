import { Match, Show, Switch } from 'solid-js'
import type { ChatItem as ChatItemData } from '../chat.ts'
import Markdown from './Markdown.tsx'
import SubagentCard from './SubagentCard.tsx'
import TurnFooter from './TurnFooter.tsx'
import ToolCall from './ToolCall.tsx'

// Renders one entry in the chat: a message, a thought, a tool call or an error.
// waiting: ids of the tool calls waiting for a permission answer.
export default function ChatItem(props: { item: ChatItemData; waiting: Set<string> }) {
  return (
    <Switch>
      <Match when={props.item.kind === 'user' && props.item}>
        {(item) => <div class="message-user">{item().text}</div>}
      </Match>
      <Match when={props.item.kind === 'agent' && props.item}>
        {(item) => <Markdown class="message-agent" text={item().text} />}
      </Match>
      <Match when={props.item.kind === 'thought' && props.item}>
        {(item) => (
          <details class="thought">
            <summary class="thought-summary">
              <span class="thought-chevron" aria-hidden="true">›</span>
              Thinking
            </summary>
            <div class="thought-text">{item().text}</div>
          </details>
        )}
      </Match>
      <Match when={props.item.kind === 'tool' && props.item}>
        {(item) => (
          <Show when={item().children} fallback={<ToolCall tool={item()} waiting={props.waiting} />}>
            <SubagentCard agent={item()} waiting={props.waiting} />
          </Show>
        )}
      </Match>
      <Match when={props.item.kind === 'turn_summary' && props.item}>
        {(item) => <TurnFooter credits={item().credits} elapsedMs={item().elapsedMs} />}
      </Match>
      <Match when={props.item.kind === 'error' && props.item}>
        {(item) => <div class="message-error">{item().message}</div>}
      </Match>
    </Switch>
  )
}
