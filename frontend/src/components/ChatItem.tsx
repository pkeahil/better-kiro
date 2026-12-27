import { Match, Show, Switch } from 'solid-js'
import type { ChatItem as ChatItemData } from '../chat.ts'
import { renderMarkdown } from '../markdown.ts'
import SubagentCard from './SubagentCard.tsx'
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
        {/* renderMarkdown escapes any HTML in the agent's text, so innerHTML is safe here. */}
        {(item) => <div class="message-agent" innerHTML={renderMarkdown(item().text)} />}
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
      <Match when={props.item.kind === 'error' && props.item}>
        {(item) => <div class="message-error">{item().message}</div>}
      </Match>
    </Switch>
  )
}
