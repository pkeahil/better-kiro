import { Match, Switch } from 'solid-js'
import type { ToolItem } from '../chat.ts'
import { AttentionIcon, SpinnerIcon } from './icons.tsx'

// The status before a tool call's title: an amber "!" while it waits for the
// user, a spinner while it runs, otherwise a mark for how it ended.
export default function ToolStatusIcon(props: { tool: ToolItem; waiting: boolean }) {
  return (
    <span class={['tool-call-icon', props.waiting ? 'waiting' : props.tool.status]}>
      <Switch fallback={'…'}>
        <Match when={props.waiting}>
          <AttentionIcon />
        </Match>
        <Match when={props.tool.status === 'in_progress'}>
          <span class="tool-call-spinner">
            <SpinnerIcon />
          </span>
        </Match>
        <Match when={props.tool.status === 'completed'}>✓</Match>
        <Match when={props.tool.status === 'failed'}>✗</Match>
      </Switch>
    </span>
  )
}
