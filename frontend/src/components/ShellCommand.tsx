import { createMemo, Loading } from 'solid-js'
import { formatCommand } from '../shell.ts'
import CopyButton from './CopyButton.tsx'

// Finished results by command, so a command that is shown again (a tab opened
// again, a row reopened) appears at once, with no plain text first. Oldest
// first; the oldest is dropped when it is full.
const MAX_CACHED = 300
const cache = new Map<string, Promise<string>>()

function highlighted(command: string): Promise<string> {
  let html = cache.get(command)
  if (!html) {
    html = (async () => {
      const formatted = formatCommand(command)
      const { highlightCommand } = await import('../highlight.ts')
      return highlightCommand(await formatted)
    })()
    cache.set(command, html)
    if (cache.size > MAX_CACHED) cache.delete(cache.keys().next().value!)
  }
  return html
}

// Shows a shell command laid out over several lines for readability (see
// shellFormat.ts) and highlighted as a shell script, with heredoc bodies in
// their own language (see highlightCommand in highlight.ts).
// Until that is ready, the command is shown as it came.
// A Copy button copies what is shown, laid out as it is, which runs the same
// as the command the agent sent.
// plain: without the box, for tool call rows (ToolCall.tsx).
export default function ShellCommand(props: { command: string; plain?: boolean }) {
  const html = createMemo(() => highlighted(props.command))
  const className = () => (props.plain ? 'shell-command-plain' : 'shell-command')
  let row: HTMLDivElement | undefined

  return (
    <div class="shell-command-row" ref={(el) => (row = el)}>
      <Loading fallback={<pre class={className()}>{props.command}</pre>}>
        {/* Shiki escapes the command, so innerHTML is safe here. */}
        <div class={className()} innerHTML={html()} />
      </Loading>
      {/* The first thing in the row is the command, whichever of the two
          above is on the page. */}
      <CopyButton text={() => row?.firstElementChild?.textContent ?? props.command} label="Copy command" />
    </div>
  )
}
