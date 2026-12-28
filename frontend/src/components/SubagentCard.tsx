import { createMemo, createSignal, For, Show, type Element } from 'solid-js'
import type { SubagentText, ToolItem } from '../chat.ts'
import { renderMarkdown } from '../markdown.ts'
import ToolCallRow from './ToolCallRow.tsx'
import ToolStatusIcon from './ToolStatusIcon.tsx'

interface Props {
  agent: ToolItem // a tool item with `children`
  // Ids of the tool calls waiting for a permission answer, including
  // sub-agents whose own calls are waiting.
  waiting: Set<string>
}

// "12s", "1m 14s", "1h 3m".
function formatDuration(startedAt?: string, endedAt?: string): string | null {
  if (!startedAt || !endedAt) return null
  const seconds = Math.round((Date.parse(endedAt) - Date.parse(startedAt)) / 1000)
  if (!Number.isFinite(seconds) || seconds < 0) return null
  if (seconds < 60) return `${seconds}s`
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m ${seconds % 60}s`
  return `${Math.floor(seconds / 3600)}h ${Math.floor((seconds % 3600) / 60)}m`
}

// The sub-agent's thinking (collapsed, like in the chat) or a message.
function SubagentTextView(props: { text: SubagentText }) {
  return (
    <Show
      when={props.text.kind === 'thought'}
      fallback={
        // renderMarkdown escapes any HTML in the text, so innerHTML is safe here.
        <div class="subagent-message" innerHTML={renderMarkdown(props.text.text)} />
      }
    >
      <details class="thought">
        <summary class="thought-summary">
          <span class="thought-chevron" aria-hidden="true">›</span>
          Thinking
        </summary>
        <div class="thought-text">{props.text.text}</div>
      </details>
    </Show>
  )
}

// One of the card's dropdowns (Task, Activity). Closed, it is one quiet line.
// `open` is where it starts; once the user opens or closes it, it stays that
// way.
function SubagentSection(props: { label: string; open: boolean; children: Element }) {
  const [chosen, setChosen] = createSignal<boolean | null>(null)
  const open = () => chosen() ?? props.open

  return (
    <details
      class="subagent-section"
      open={open()}
      onToggle={(event) => {
        // Also fires when `open` changes from props.open. Only a change the
        // user made differs from open(), so only that is recorded.
        const isOpen = event.currentTarget.open
        if (isOpen !== open()) setChosen(isOpen)
      }}
    >
      <summary class="subagent-section-summary">
        <span class="subagent-section-chevron" aria-hidden="true">›</span>
        {props.label}
      </summary>
      <div class="subagent-section-body">{props.children}</div>
    </details>
  )
}

// A sub-agent: one card for the task the agent handed off and everything the
// sub-agent did for it.
//
// Collapsed, the title is why the agent started it (Kiro's "explanation"),
// with the sub-agent's name, how many tool calls it made, and how long it
// took, or what it is doing now while it runs.
//
// Expanded, it shows its report, then two dropdowns: its Activity, which is
// everything it did in order (thinking, tool calls and messages), and the
// Task it was given. Activity starts open while there is no report yet.
export default function SubagentCard(props: Props) {

  const children = () => props.agent.children ?? []

  // Activity shows everything except the sub-agent's final message: Kiro sends
  // that both as a message and as the card's result, and it is the Report.
  const activity = createMemo(() => {
    const report = props.agent.output?.trim()
    if (!report) return children()
    return children().filter((child) => !(child.kind === 'agent' && child.text.trim() === report))
  })
  const toolCalls = () => children().filter((child): child is ToolItem => child.kind === 'tool')
  const running = () => props.agent.status === 'pending' || props.agent.status === 'in_progress'
  const task = () => {
    const prompt = props.agent.input?.prompt
    return typeof prompt === 'string' ? prompt : undefined
  }
  const title = () => props.agent.explanation ?? task()?.split('\n')[0] ?? props.agent.title
  const duration = () => formatDuration(props.agent.startedAt, props.agent.endedAt)
  const details = () => {
    const count = toolCalls().length
    const parts = [props.agent.agentName, `${count} tool ${count === 1 ? 'call' : 'calls'}`]
    const time = !running() && duration()
    if (time) parts.push(time)
    return parts.filter(Boolean).join(' · ')
  }

  // The newest of the sub-agent's calls that hasn't finished yet.
  const current = createMemo(() =>
    [...toolCalls()].reverse().find((child) => child.status === 'pending' || child.status === 'in_progress'),
  )

  const hasReport = () => !running() && props.agent.output !== undefined

  return (
    <details class={['subagent', props.agent.status]}>
      <summary class="subagent-summary">
        <span class="subagent-chevron" aria-hidden="true">›</span>
        <ToolStatusIcon tool={props.agent} waiting={props.waiting.has(props.agent.toolCallId)} />
        <span class="subagent-title">{title()}</span>
        {/* The details, as one muted run of text: name · tool calls · time. */}
        <span class="subagent-separator" aria-hidden="true">·</span>
        <span class="subagent-details">{details()}</span>
        <Show when={running() && current()}>
          {(now) => <span class="subagent-activity">now: {now().title}</span>}
        </Show>
      </summary>

      {/* Most wanted first: what it found, how it got there, what it was asked. */}
      <div class="subagent-body">
        <Show when={hasReport()}>
          {/* renderMarkdown escapes any HTML in the text, so innerHTML is safe here. */}
          <div class="subagent-report" innerHTML={renderMarkdown(props.agent.output ?? '')} />
        </Show>

        <SubagentSection label="Activity" open={!hasReport()}>
          <Show when={activity().length > 0} fallback={<p class="subagent-empty">Nothing yet</p>}>
            <div class="subagent-activity-list">
              <For each={activity()}>
                {(child) => (
                  <Show
                    when={child.kind === 'tool' ? (child as ToolItem) : null}
                    fallback={<SubagentTextView text={child as SubagentText} />}
                  >
                    {(tool) => <ToolCallRow tool={tool()} waiting={props.waiting} />}
                  </Show>
                )}
              </For>
            </div>
          </Show>
        </SubagentSection>

        <Show when={task()}>
          {(text) => (
            <SubagentSection label="Task" open={false}>
              {/* renderMarkdown escapes any HTML in the text, so innerHTML is safe here. */}
              <div class="subagent-task" innerHTML={renderMarkdown(text())} />
            </SubagentSection>
          )}
        </Show>
      </div>
    </details>
  )
}
