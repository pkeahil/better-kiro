import { createMemo, Loading } from 'solid-js'
import type { FileEdit as FileEditData } from '../chat.ts'
import { linesOf, summaryOf } from '../fileEditLines.ts'

// Files longer than this are shown without highlighting: highlighting every
// line of a very long file would hold up the page.
const MAX_HIGHLIGHTED_LINES = 2000

interface Props {
  edit: FileEditData
  // True when the tool created the file, so all of it is new.
  isNew: boolean
}

// A file the agent wrote, or a change it made to one: the path, then the code,
// highlighted for the file's language, in a window that scrolls. Whole files
// get line numbers. A change gets "-" and "+" on the lines that changed, and
// when Kiro said where it happened, line numbers and the lines around it
// (see fileEditLines.ts).
export default function FileEdit(props: Props) {
  const lines = createMemo(() => linesOf(props.edit, props.isNew))
  const code = () => lines().map((line) => line.text).join('\n')

  // highlight.ts, and Shiki with it, is loaded the first time a file is shown.
  // What it reads is read before the first await: Solid only tracks reads
  // made before it, so these are what make it run again.
  const html = createMemo(async () => {
    const all = lines()
    const text = code()
    const path = all.length <= MAX_HIGHLIGHTED_LINES ? props.edit.path : null
    const { highlight } = await import('../highlight.ts')
    return highlight(text, path, { class: (index) => all[index]?.kind, gutter: (index) => all[index]?.gutter })
  })

  return (
    <div class="file-edit">
      <p class="file-edit-header">
        <span class="file-edit-path">{props.edit.path}</span>
        <span class="file-edit-summary">{summaryOf(lines(), props.edit)}</span>
      </p>
      <div class="file-edit-code">
        {/* Until the highlighter and the language have loaded, the plain text. */}
        <Loading fallback={<pre class="file-edit-plain">{code()}</pre>}>
          {/* Shiki escapes the code, so innerHTML is safe here. */}
          <div innerHTML={html()} />
        </Loading>
      </div>
    </div>
  )
}
