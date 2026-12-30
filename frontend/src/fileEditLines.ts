// The lines FileEdit.tsx shows for a file a tool wrote or changed: the code,
// its kind (new, added, removed, ...) and the gutter before it.
import { diffLines } from 'diff'
import type { FileEdit } from './chat.ts'

// How each line is marked. "file" is a line of a file shown as it is, "created"
// a line of a new file, and the rest are a change's lines.
export type LineKind = 'file' | 'created' | 'added' | 'removed' | 'same'

export interface Line {
  kind: LineKind
  text: string
  // What is shown before the line: its number, and "+" or "-" in a change.
  gutter: string
}

// "a\nb\n" -> ["a", "b"]: the newline at the end doesn't start another line.
const splitLines = (text: string) => text.replace(/\n$/, '').split('\n')

// A gutter is fixed in width (numbers up to 9999), so the code lines up. The
// sign is "+" or "-" in a change, or a space for a line that didn't change.
const gutterOf = (number: number | null, sign = ' ') =>
  `${number === null ? '' : number}`.padStart(4) + ' ' + sign

// The lines to show.
//
// A whole file is shown as it is, numbered from 1, or as all new lines if the
// file didn't exist before.
//
// A replacement is shown as a diff: jsdiff's diffLines finds the lines both
// texts share, and the rest are removed or added. If Kiro said where it
// happened (startLine), the lines before and after are shown too, and every
// line has its number: a removed line has its number in the old file, and all
// others their number in the new file. Without a position the diff has only
// the "+" and "-".
export function linesOf(edit: FileEdit, isNew: boolean): Line[] {
  if (edit.oldText === undefined) {
    const kind = isNew ? 'created' : 'file'
    return splitLines(edit.newText).map((text, i) => ({ kind, text, gutter: gutterOf(i + 1) }))
  }

  const located = edit.startLine !== undefined
  const before = edit.before ?? []
  // The line number the next old line and the next new line have. They are the
  // same until the change.
  let oldNumber = (edit.startLine ?? 1) - before.length
  let newNumber = oldNumber

  const context = (texts: string[]): Line[] =>
    texts.map((text) => ({ kind: 'same', text, gutter: gutterOf(located ? newNumber++ : null) }))

  const lines = context(before)
  oldNumber = newNumber
  for (const part of diffLines(edit.oldText, edit.newText)) {
    for (const text of splitLines(part.value)) {
      if (part.added) {
        lines.push({ kind: 'added', text, gutter: gutterOf(located ? newNumber : null, '+') })
        newNumber++
      } else if (part.removed) {
        lines.push({ kind: 'removed', text, gutter: gutterOf(located ? oldNumber : null, '-') })
        oldNumber++
      } else {
        lines.push({ kind: 'same', text, gutter: gutterOf(located ? newNumber : null) })
        oldNumber++
        newNumber++
      }
    }
  }
  lines.push(...context(edit.after ?? []))
  return lines
}

// "12 lines" for a file, "+3 −1" for a change, "line 40 · +3 −1" for a change
// whose place is known.
export function summaryOf(lines: Line[], edit: FileEdit): string {
  if (edit.oldText === undefined) return `${lines.length} ${lines.length === 1 ? 'line' : 'lines'}`
  const added = lines.filter((line) => line.kind === 'added').length
  const removed = lines.filter((line) => line.kind === 'removed').length
  const place = edit.startLine === undefined ? '' : `line ${edit.startLine} · `
  return `${place}+${added} −${removed}`
}

