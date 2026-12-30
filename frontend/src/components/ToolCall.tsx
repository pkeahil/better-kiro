import { createMemo, createSignal, flush, Show } from 'solid-js'
import type { ToolItem } from '../chat.ts'
import { splitShellResult } from '../shellResult.ts'
import CopyButton from './CopyButton.tsx'
import FileEdit from './FileEdit.tsx'
import ShellCommand from './ShellCommand.tsx'
import ToolOutput from './ToolOutput.tsx'
import ToolStatusIcon from './ToolStatusIcon.tsx'

interface Props {
  tool: ToolItem
  // Ids of the tool calls waiting for a permission answer.
  waiting: Set<string>
}

// A tool call, as one flat row: status, title and tool name. It is used in
// the chat and in a sub-agent's activity. Sub-agents themselves are shown by
// SubagentCard.
//
// Opened, it shows the command and its output together, like a terminal: the
// command after a "$", what it printed, and its exit code. Kiro's "Output:" and
// "Exit Code:" wrapper is taken off (see shellResult.ts).
// After a row opens, scrolls just far enough to show what opened. The row's
// header stays where it was (it is what was clicked, and clicking it again
// closes the row). If the row is now cut off at the bottom, the view moves up
// until its end is visible, but never so far that the header leaves the top.
// A row that is fully visible doesn't move the view.
function revealOpened(row: HTMLElement) {
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches
  row.scrollIntoView({ block: 'nearest', behavior: reduceMotion ? 'auto' : 'smooth' })
}

export default function ToolCall(props: Props) {
  const [opened, setOpened] = createSignal(false)
  const result = createMemo(() => (props.tool.output === undefined ? null : splitShellResult(props.tool.output)))
  // For a file tool, the file's name in place of the tool's: Kiro sends no
  // tool name for them, only the kind, "edit".
  const name = () => (props.tool.edit ? props.tool.edit.path.split('/').pop() : props.tool.toolName)
  // A file tool's output only repeats what was done ("Created the … file"),
  // so it is shown only when the call failed, to say why.
  const showResult = () => !props.tool.edit || props.tool.status === 'failed'

  return (
    <details
      class={['tool-call', props.tool.status]}
      onToggle={(event) => {
        const row = event.currentTarget
        if (!row.open) return
        setOpened(true)
        flush() // build the body now, so it has its height before scrolling
        revealOpened(row)
      }}
    >
      {/* No chevron: the status icon and the hover background show it opens,
          and the whole row opens it. */}
      <summary class="tool-call-summary">
        <ToolStatusIcon tool={props.tool} waiting={props.waiting.has(props.tool.toolCallId)} />
        <span class="tool-call-title">{props.tool.title}</span>
        <span class="tool-call-separator" aria-hidden="true">·</span>
        <span class="tool-call-name" title={props.tool.edit?.path}>
          {name()}
        </span>
      </summary>

      {/* Built when the row is first opened, not when it is created: a long
          conversation has hundreds of rows, and parsing and highlighting every
          command would hold up showing it. Once built, it stays. */}
      <Show when={opened()}>
        <div class="tool-call-body">
          <Show when={props.tool.command}>
            {(command) => (
              <div class="tool-call-command">
                <span class="tool-call-prompt" aria-hidden="true">
                  $
                </span>
                <ShellCommand command={command()} plain />
              </div>
            )}
          </Show>

          {/* Kiro's result says whether Write File made a new file ("Created
              the … file") or replaced one ("Overwrote the … file"). */}
          <Show when={props.tool.edit}>
            {(edit) => <FileEdit edit={edit()} isNew={/^Created /.test(props.tool.output ?? '')} />}
          </Show>

          <Show when={props.tool.input}>
            {(input) => (
              <div class="tool-call-input-row">
                <pre class="tool-call-input">{JSON.stringify(input(), null, 2)}</pre>
                <CopyButton text={JSON.stringify(input(), null, 2)} label="Copy input" />
              </div>
            )}
          </Show>

          {/* What it printed and its exit code, under a line that separates them
              from the command or input above. */}
          <Show when={showResult() && result()}>
            {(shown) => (
              <Show when={shown().printed || shown().exitCode !== null}>
                <div class="tool-call-result">
                  <Show when={shown().printed}>
                    <ToolOutput text={shown().printed} />
                  </Show>
                  <Show when={shown().exitCode !== null}>
                    <span class={['tool-call-exit', { failed: shown().exitCode !== 0 }]}>
                      exit {shown().exitCode}
                    </span>
                  </Show>
                </div>
              </Show>
            )}
          </Show>
        </div>
      </Show>
    </details>
  )
}
