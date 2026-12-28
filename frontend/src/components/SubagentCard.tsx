import { createMemo, createSignal, For, Match, Show, Switch } from 'solid-js'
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

type Tab = 'report' | 'activity' | 'task'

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

// A sub-agent: one card for the task the agent handed off and everything the
// sub-agent did for it.
//
// Collapsed, the title is why the agent started it (Kiro's "explanation"),
// with the sub-agent's name, how many tool calls it made, and how long it
// took, or what it is doing now while it runs.
//
// Expanded, it shows one of three tabs: its Report; its Activity, which is
// everything it did in order (thinking, tool calls and messages); or the Task
// it was given. It opens on Activity while running and on Report when done,
// until the user picks a tab.
export default function SubagentCard(props: Props) {
  const [chosenTab, setChosenTab] = createSignal<Tab | null>(null)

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

  // The newest of the sub-agent's calls that hasn't finished yet.
  const current = createMemo(() =>
    [...toolCalls()].reverse().find((child) => child.status === 'pending' || child.status === 'in_progress'),
  )

  const tab = (): Tab => {
    const chosen = chosenTab()
    if (chosen) return chosen
    return !running() && props.agent.output !== undefined ? 'report' : 'activity'
  }

  const tabs = (): { id: Tab; label: string }[] => [
    ...(props.agent.output !== undefined ? [{ id: 'report' as Tab, label: 'Report' }] : []),
    { id: 'activity', label: 'Activity' },
    ...(task() ? [{ id: 'task' as Tab, label: 'Task' }] : []),
  ]

  return (
    <details class={['subagent', props.agent.status]}>
      <summary class="subagent-summary">
        <span class="subagent-chevron" aria-hidden="true">›</span>
        <ToolStatusIcon tool={props.agent} waiting={props.waiting.has(props.agent.toolCallId)} />
        <span class="subagent-title">{title()}</span>
        <span class="subagent-name">{props.agent.agentName}</span>
        <span class="subagent-meta">
          {toolCalls().length} tool {toolCalls().length === 1 ? 'call' : 'calls'}
        </span>
        <Show
          when={running()}
          fallback={
            <Show when={duration()}>{(time) => <span class="subagent-meta">{time()}</span>}</Show>
          }
        >
          <Show when={current()}>{(now) => <span class="subagent-activity">now: {now().title}</span>}</Show>
        </Show>
      </summary>

      <div class="subagent-body">
        <div class="subagent-tabs" role="tablist">
          <For each={tabs()}>
            {(item) => (
              <button
                class={['subagent-tab', { active: tab() === item.id }]}
                role="tab"
                aria-selected={tab() === item.id ? 'true' : 'false'}
                onClick={() => setChosenTab(item.id)}
              >
                {item.label}
              </button>
            )}
          </For>
        </div>

        <div class="subagent-panel" role="tabpanel">
          <Switch>
            <Match when={tab() === 'report'}>
              {/* renderMarkdown escapes any HTML in the text, so innerHTML is safe here. */}
              <div class="subagent-report" innerHTML={renderMarkdown(props.agent.output ?? '')} />
            </Match>
            <Match when={tab() === 'activity'}>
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
            </Match>
            <Match when={tab() === 'task'}>
              <p class="subagent-task">{task()}</p>
            </Match>
          </Switch>
        </div>
      </div>
    </details>
  )
}
