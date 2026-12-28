import { createMemo, Show } from 'solid-js'

// A tool's output, in a window about 20 lines tall that scrolls (see
// .tool-output-text in App.css).
export default function ToolOutput(props: { text: string }) {
  const text = createMemo(() => props.text.trimEnd())

  return (
    <Show when={text()} fallback={<p class="tool-output-empty">No output</p>}>
      <pre class="tool-output-text">{text()}</pre>
    </Show>
  )
}
