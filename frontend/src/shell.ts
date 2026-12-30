// Formats shell commands for display, using sh-syntax (mvdan/sh compiled to
// WebAssembly) to parse them.
//
// The parser is about 1.2 MB gzipped, so it is only downloaded the first time
// a command is formatted, not when the page loads.
//
// Kiro runs commands in the user's login shell, which may be zsh, but sh-syntax
// has no zsh mode. Commands are parsed as bash, which covers what agents
// usually write. Anything that fails to parse is shown unchanged.
import type { File } from 'sh-syntax'
import wasmUrl from 'sh-syntax/main.wasm?url'
import { analyzeShell, formatShell, type FormattedCommand } from './shellFormat.ts'

type Parse = (text: string) => Promise<File>

let parser: Promise<Parse> | null = null

function loadParser(): Promise<Parse> {
  parser ??= import('sh-syntax').then(({ getProcessor }) => {
    const processor = getProcessor(() => fetch(wasmUrl))
    return (text: string) => processor(text)
  })
  // A failed download is tried again next time, not remembered.
  parser.catch(() => (parser = null))
  return parser
}

// Downloads and starts the parser, so the first command isn't waiting for it.
export async function preloadParser(): Promise<void> {
  await loadParser()
}

// The command laid out, with the parts that are shown differently. The laid
// out text is parsed again (a fraction of a millisecond for a command), so the
// parts' positions are in the text as shown.
export async function formatCommand(command: string): Promise<FormattedCommand> {
  try {
    const parse = await loadParser()
    const file = await parse(command)
    const text = formatShell(command, file)
    const parts = analyzeShell(text, text === command ? file : await parse(text))
    return { text, ...parts }
  } catch {
    return { text: command, dimmed: 0, embedded: [] }
  }
}
