import { createMemo, Show } from 'solid-js'
import CopyButton from './CopyButton.tsx'

// A tool's output, in a window about 20 lines tall that scrolls (see
// .tool-output-text in App.css), with a button to copy all of it.
export default function ToolOutput(props: { text: string }) {
  const text = createMemo(() => props.text.trimEnd())

  return (
    <Show when={text()} fallback={<p class="tool-output-empty">No output</p>}>
      <div class="tool-output-row">
        <pre class="tool-output-text">{text()}</pre>
        <CopyButton text={text()} label="Copy output" />
      </div>
    </Show>
  )
}
