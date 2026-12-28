import { diffLines } from 'diff'
import { createMemo, Loading } from 'solid-js'
import type { FileEdit as FileEditData } from '../chat.ts'

// Files longer than this are shown without highlighting: highlighting every
// line of a very long file would hold up the page.
const MAX_HIGHLIGHTED_LINES = 2000

// How each line is marked. "file" is a line of a file shown as it is, "created"
// a line of a new file, and the rest are a change's lines.
type LineKind = 'file' | 'created' | 'added' | 'removed' | 'same'

interface Line {
  kind: LineKind
  text: string
}

// "a\nb\n" -> ["a", "b"]: the newline at the end doesn't start another line.
const splitLines = (text: string) => text.replace(/\n$/, '').split('\n')

// The lines to show. A whole file is shown as it is, or as all new lines if
// the file didn't exist before. A replacement is shown as a diff: jsdiff's
// diffLines finds the lines both texts share, and the rest are removed or
// added.
function linesOf(edit: FileEditData, isNew: boolean): Line[] {
  if (edit.oldText === undefined) {
    const kind = isNew ? 'created' : 'file'
    return splitLines(edit.newText).map((text) => ({ kind, text }))
  }
  return diffLines(edit.oldText, edit.newText).flatMap((part) => {
    const kind: LineKind = part.added ? 'added' : part.removed ? 'removed' : 'same'
    return splitLines(part.value).map((text) => ({ kind, text }))
  })
}

// "12 lines" for a file, "+3 −1" for a change.
function summaryOf(lines: Line[], isChange: boolean): string {
  if (!isChange) return `${lines.length} ${lines.length === 1 ? 'line' : 'lines'}`
  const added = lines.filter((line) => line.kind === 'added').length
  const removed = lines.filter((line) => line.kind === 'removed').length
  return `+${added} −${removed}`
}

interface Props {
  edit: FileEditData
  // True when the tool created the file, so all of it is new.
  isNew: boolean
}

// A file the agent wrote, or a change it made to one: the path, then the code,
// highlighted for the file's language, in a window that scrolls. Whole files
// get line numbers; changes get a "-" or "+" on the lines that changed.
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
    return highlight(text, path, (index) => all[index]?.kind)
  })

  return (
    <div class="file-edit">
      <p class="file-edit-header">
        <span class="file-edit-path">{props.edit.path}</span>
        <span class="file-edit-summary">{summaryOf(lines(), props.edit.oldText !== undefined)}</span>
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
