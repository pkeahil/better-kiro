import { createMemo, Loading } from 'solid-js'
import { formatCommand } from '../shell.ts'

// Shows a shell command split over several lines for readability.
// Until the formatted version is ready, the command is shown as it came.
export default function ShellCommand(props: { command: string }) {
  const formatted = createMemo(() => formatCommand(props.command))

  return (
    <Loading fallback={<pre class="shell-command">{props.command}</pre>}>
      <pre class="shell-command">{formatted()}</pre>
    </Loading>
  )
}
