import { createMemo, createSignal, Show } from 'solid-js'

// Long output is cut to a preview. Lines are the main limit because they set
// the height on screen. The character limit catches output with very long
// lines, such as minified files or JSON on one line.
const PREVIEW_LINES = 12
const PREVIEW_CHARS = 1500

// A tool's output, with a "Show all" button when it is longer than the preview.
// plain: without the box, for the flat tool call rows in a sub-agent's card.
export default function ToolOutput(props: { text: string; plain?: boolean }) {
  const [expanded, setExpanded] = createSignal(false)

  const text = createMemo(() => props.text.trimEnd())
  const lineCount = createMemo(() => text().split('\n').length)
  const preview = createMemo(() => text().split('\n').slice(0, PREVIEW_LINES).join('\n').slice(0, PREVIEW_CHARS))
  const isLong = createMemo(() => preview().length < text().length)

  return (
    <Show when={text()} fallback={<p class="tool-output-empty">No output</p>}>
      <div class="tool-output">
        <pre class={props.plain ? 'tool-output-plain-text' : 'tool-output-text'}>
          {expanded() || !isLong() ? text() : preview()}
        </pre>
        <Show when={isLong()}>
          <button class="tool-output-toggle" onClick={() => setExpanded((value) => !value)}>
            {expanded() ? 'Show less' : `Show all ${lineCount()} lines`}
          </button>
        </Show>
      </div>
    </Show>
  )
}
