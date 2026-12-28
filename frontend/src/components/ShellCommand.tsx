import { createMemo, Loading } from 'solid-js'
import { formatCommand } from '../shell.ts'

// Shows a shell command laid out over several lines for readability (see
// shellFormat.ts) and highlighted as a shell script, with heredoc bodies in
// their own language (see highlightCommand in highlight.ts).
// Until that is ready, the command is shown as it came.
// plain: without the box, for tool call rows (ToolCall.tsx).
export default function ShellCommand(props: { command: string; plain?: boolean }) {
  // The command is read before the first await, so Solid tracks it.
  const html = createMemo(async () => {
    const formatted = formatCommand(props.command)
    const { highlightCommand } = await import('../highlight.ts')
    return highlightCommand(await formatted)
  })
  const className = () => (props.plain ? 'shell-command-plain' : 'shell-command')

  return (
    <Loading fallback={<pre class={className()}>{props.command}</pre>}>
      {/* Shiki escapes the command, so innerHTML is safe here. */}
      <div class={className()} innerHTML={html()} />
    </Loading>
  )
}
