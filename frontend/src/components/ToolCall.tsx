import { Show } from 'solid-js'
import type { ToolItem } from '../chat.ts'
import ShellCommand from './ShellCommand.tsx'
import ToolOutput from './ToolOutput.tsx'
import ToolStatusIcon from './ToolStatusIcon.tsx'

interface Props {
  tool: ToolItem
  // Ids of the tool calls waiting for a permission answer.
  waiting: Set<string>
}

// A tool call, collapsed to one line: status, title and tool name.
// Expanded, it shows the command (or the tool's input) and then the output.
// Sub-agents are shown by SubagentCard instead.
export default function ToolCall(props: Props) {
  return (
    <details class={['tool-call', props.tool.status]}>
      <summary class="tool-call-summary">
        <span class="tool-call-chevron" aria-hidden="true">›</span>
        <ToolStatusIcon tool={props.tool} waiting={props.waiting.has(props.tool.toolCallId)} />
        <span class="tool-call-title">{props.tool.title}</span>
        <span class="tool-call-separator">·</span>
        <span class="tool-call-name">{props.tool.toolName}</span>
      </summary>

      <div class="tool-call-body">
        <Show when={props.tool.command}>
          {(command) => (
            <section class="tool-call-section">
              <h4 class="tool-call-section-label">Command</h4>
              <ShellCommand command={command()} />
            </section>
          )}
        </Show>

        <Show when={props.tool.input}>
          {(input) => (
            <section class="tool-call-section">
              <h4 class="tool-call-section-label">Input</h4>
              <pre class="tool-call-input">{JSON.stringify(input(), null, 2)}</pre>
            </section>
          )}
        </Show>

        <Show when={props.tool.output !== undefined}>
          <section class="tool-call-section">
            <h4 class="tool-call-section-label">Output</h4>
            <ToolOutput text={props.tool.output ?? ''} />
          </section>
        </Show>
      </div>
    </details>
  )
}
