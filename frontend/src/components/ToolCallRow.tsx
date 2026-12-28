import { createMemo, Show } from 'solid-js'
import type { ToolItem } from '../chat.ts'
import { splitShellResult } from '../shellResult.ts'
import ShellCommand from './ShellCommand.tsx'
import ToolOutput from './ToolOutput.tsx'
import ToolStatusIcon from './ToolStatusIcon.tsx'

interface Props {
  tool: ToolItem
  // Ids of the tool calls waiting for a permission answer.
  waiting: Set<string>
}

// A tool call inside a sub-agent's card, as a plain row instead of a card of
// its own, so the card doesn't fill up with boxes inside boxes.
//
// Opened, it shows the command and its output together, like a terminal: the
// command after a "$", what it printed, and its exit code. Kiro's "Output:" and
// "Exit Code:" wrapper is taken off (see shellResult.ts).
export default function ToolCallRow(props: Props) {
  const result = createMemo(() => (props.tool.output === undefined ? null : splitShellResult(props.tool.output)))

  return (
    <details class={['tool-call-row', props.tool.status]}>
      {/* No chevron: rows inside a card are kept quieter than the card's own
          header. The whole row opens it. */}
      <summary class="tool-call-row-summary">
        <ToolStatusIcon tool={props.tool} waiting={props.waiting.has(props.tool.toolCallId)} />
        <span class="tool-call-row-title">{props.tool.title}</span>
        <span class="tool-call-row-separator" aria-hidden="true">·</span>
        <span class="tool-call-row-name">{props.tool.toolName}</span>
      </summary>

      <div class="tool-call-row-body">
        <Show when={props.tool.command}>
          {(command) => (
            <div class="tool-call-row-command">
              <span class="tool-call-row-prompt" aria-hidden="true">
                $
              </span>
              <ShellCommand command={command()} plain />
            </div>
          )}
        </Show>

        <Show when={props.tool.input}>
          {(input) => <pre class="tool-call-row-input">{JSON.stringify(input(), null, 2)}</pre>}
        </Show>

        <Show when={result()}>
          {(shown) => (
            <>
              <Show when={shown().printed}>
                <ToolOutput text={shown().printed} plain />
              </Show>
              <Show when={shown().exitCode !== null}>
                <span class={['tool-call-row-exit', { failed: shown().exitCode !== 0 }]}>
                  exit {shown().exitCode}
                </span>
              </Show>
            </>
          )}
        </Show>
      </div>
    </details>
  )
}
