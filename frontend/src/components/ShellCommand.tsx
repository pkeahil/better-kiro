import { createMemo, Loading } from 'solid-js'
import { formatCommand } from '../shell.ts'

// Shows a shell command split over several lines for readability.
// Until the formatted version is ready, the command is shown as it came.
// plain: without the box, for the flat tool call rows in a sub-agent's card.
export default function ShellCommand(props: { command: string; plain?: boolean }) {
  const formatted = createMemo(() => formatCommand(props.command))
  const className = () => (props.plain ? 'shell-command-plain' : 'shell-command')

  return (
    <Loading fallback={<pre class={className()}>{props.command}</pre>}>
      <pre class={className()}>{formatted()}</pre>
    </Loading>
  )
}
