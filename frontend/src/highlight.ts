// Syntax highlighting with Shiki, for files the agent writes and for shell
// commands.
//
// Shiki uses the same grammars as VS Code (TextMate grammars). It reads the
// code with each language's grammar, splits it into tokens such as keywords and
// strings, and gives each token a color from a theme.
//
// What is loaded, and when:
// - This module itself is loaded only when the first file or command is shown
//   (FileEdit and ShellCommand import it with import()), so the page loads
//   without it.
// - The core and the JavaScript regex engine are loaded once. The engine runs
//   the grammars' regular expressions with the browser's own RegExp, so there
//   is no WebAssembly file to download.
// - Each language's grammar, and the two themes, are separate files that Vite
//   splits out. A grammar is downloaded the first time it is needed.
//
// The HTML is built here from Shiki's tokens (render below): a <pre> with one
// element per line and one per token, each with this app's classes. Each
// token's colors come as CSS variables for the light and the dark theme, so
// App.css picks one with prefers-color-scheme, like the rest of the app.

import { createHighlighterCore, type HighlighterCore } from 'shiki/core'
import { createJavaScriptRegexEngine } from 'shiki/engine/javascript'
import { bundledLanguages } from 'shiki/langs'
import { bundledThemes } from 'shiki/themes'
import type { EmbeddedCode, FormattedCommand } from './shellFormat.ts'

const LIGHT_THEME = 'github-light'
const DARK_THEME = 'github-dark'

// Extensions and file names Shiki doesn't know by that name.
const EXTENSION_LANGUAGES: Record<string, string> = {
  mts: 'typescript',
  cts: 'typescript',
  mjs: 'javascript',
  cjs: 'javascript',
  h: 'c',
  hpp: 'cpp',
  zsh: 'shellscript',
}
const FILE_NAME_LANGUAGES: Record<string, string> = {
  dockerfile: 'docker',
  makefile: 'make',
}

// The language to highlight a file as, from its name, or null for plain text.
function languageOf(path: string): string | null {
  const name = path.split('/').pop()?.toLowerCase() ?? ''
  if (name in FILE_NAME_LANGUAGES) return FILE_NAME_LANGUAGES[name]
  const dot = name.lastIndexOf('.')
  if (dot <= 0) return null
  const extension = name.slice(dot + 1)
  const language = EXTENSION_LANGUAGES[extension] ?? extension
  return language in bundledLanguages ? language : null
}

// One highlighter for the whole page, created on first use.
let highlighter: Promise<HighlighterCore> | null = null

function getHighlighter(): Promise<HighlighterCore> {
  highlighter ??= createHighlighterCore({
    themes: [bundledThemes[LIGHT_THEME](), bundledThemes[DARK_THEME]()],
    langs: [],
    engine: createJavaScriptRegexEngine(),
  })
  // A failed download is tried again next time, not remembered.
  highlighter.catch(() => (highlighter = null))
  return highlighter
}

// Downloads and starts Shiki and the shell grammar, so the first command or
// file isn't waiting for them. Other languages load when they are first used.
export async function preloadHighlighter(): Promise<void> {
  const shiki = await getHighlighter()
  await shiki.loadLanguage(bundledLanguages.shellscript)
}

// ---- Tokens ---------------------------------------------------------------------

// A piece of text with one color. offset is where it starts in the whole text.
interface Token {
  offset: number
  content: string
  style: Record<string, string> // --shiki-light, --shiki-dark, and font styles
  dimmed?: boolean
}

// The text's tokens, line by line. language null is plain text. A language
// Shiki doesn't have is plain text too.
async function tokenize(code: string, language: string | null): Promise<Token[][]> {
  const shiki = await getHighlighter()
  let lang = 'text' // Shiki's name for plain text, always there
  if (language && language in bundledLanguages) {
    if (!shiki.getLoadedLanguages().includes(language)) {
      await shiki.loadLanguage(bundledLanguages[language as keyof typeof bundledLanguages])
    }
    lang = language
  }
  const { tokens } = shiki.codeToTokens(code, {
    lang,
    themes: { light: LIGHT_THEME, dark: DARK_THEME },
    defaultColor: false, // both themes as CSS variables
  })
  return tokens.map((line) =>
    line.map((token) => ({ offset: token.offset, content: token.content, style: token.htmlStyle ?? {} })),
  )
}

// The token cut in two at offset, if offset is inside it.
function cut(token: Token, offset: number): Token[] {
  const at = offset - token.offset
  if (at <= 0 || at >= token.content.length) return [token]
  return [
    { ...token, content: token.content.slice(0, at) },
    { ...token, offset, content: token.content.slice(at) },
  ]
}

// ---- HTML -------------------------------------------------------------------------

const escapeHtml = (text: string) =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

// What a line gets besides its tokens, by its index. class: the kind of line
// in a diff, or a heredoc's body. gutter: the text before the line, such as
// its number (not part of the code, so it can't be selected).
interface LineMarks {
  class?: (index: number) => string | undefined
  gutter?: (index: number) => string | undefined
}

// The lines as HTML. Every piece of text is escaped, so the result is safe to
// put in innerHTML.
function render(lines: Token[][], marks: LineMarks = {}): string {
  const html = lines.map((tokens, index) => {
    const extra = marks.class?.(index)
    const gutter = marks.gutter?.(index)
    const spans = tokens.map((token) => {
      const style = Object.entries(token.style)
        .map(([name, value]) => `${name}:${value}`)
        .join(';')
      const className = token.dimmed ? 'code-view-token code-view-dimmed' : 'code-view-token'
      return `<span class="${className}" style="${escapeHtml(style)}">${escapeHtml(token.content)}</span>`
    })
    const attribute = gutter === undefined ? '' : ` data-gutter="${escapeHtml(gutter)}"`
    return `<span class="code-view-line${extra ? ' ' + extra : ''}"${attribute}>${spans.join('')}</span>`
  })
  return `<pre class="code-view"><code class="code-view-code">${html.join('\n')}</code></pre>`
}

// ---- Files ---------------------------------------------------------------------------

// The code as HTML, highlighted for the language of the file at path, or as
// plain text if path is null.
export async function highlight(
  code: string,
  path: string | null,
  marks?: LineMarks,
): Promise<string> {
  return render(await tokenize(code, path === null ? null : languageOf(path)), marks)
}

// ---- Shell commands --------------------------------------------------------------------

// A shell command as HTML: highlighted as a shell script, with code in another
// language (a heredoc's body, or `python3 -c '…'`) highlighted in that
// language, and a leading `cd <dir> &&` dimmed.
//
// The whole command is highlighted as shell first, so its quotes and heredocs
// are read in context. Each piece of embedded code is then highlighted on its
// own, and its tokens take the place of the shell's tokens at its position.
export async function highlightCommand(command: FormattedCommand): Promise<string> {
  const { text, embedded } = command
  const shellLines = await tokenize(text, 'shellscript')
  const embeddedTokens = await Promise.all(
    embedded.map(async (code) => {
      const lines = await tokenize(text.slice(code.start, code.end), embeddedLanguage(code))
      return lines.flat().map((token) => ({ ...token, offset: token.offset + code.start }))
    }),
  )

  // Cut the shell's tokens where embedded code starts and ends, and where the
  // dimmed part ends, so each piece is wholly in or out.
  const cuts = [command.dimmed, ...embedded.flatMap((code) => [code.start, code.end])]
  const inEmbedded = (token: Token) =>
    embedded.some((code) => token.offset >= code.start && token.offset < code.end)

  // Each token goes on the line its offset is on: the last line starting at
  // or before it, found by binary search.
  const lineStarts = [0]
  for (let i = 0; i < text.length; i++) if (text[i] === '\n') lineStarts.push(i + 1)
  const lineOf = (offset: number) => {
    let low = 0
    let high = lineStarts.length - 1
    while (low < high) {
      const middle = Math.ceil((low + high) / 2)
      if (lineStarts[middle] <= offset) low = middle
      else high = middle - 1
    }
    return low
  }

  const lines: Token[][] = lineStarts.map(() => [])
  const shellTokens = shellLines.flat().flatMap((token) => cuts.reduce<Token[]>((pieces, at) => pieces.flatMap((piece) => cut(piece, at)), [token]))
  for (const token of [...shellTokens.filter((token) => !inEmbedded(token)), ...embeddedTokens.flat()]) {
    lines[lineOf(token.offset)].push({ ...token, dimmed: token.offset < command.dimmed })
  }
  for (const line of lines) line.sort((a, b) => a.offset - b.offset)

  // A heredoc's lines are marked, blank ones too, so its body reads as one block.
  const heredocLines = new Set(
    embedded.filter((code) => code.block).flatMap((code) => range(lineOf(code.start), lineOf(code.end))),
  )
  return render(lines, { class: (index) => (heredocLines.has(index) ? 'heredoc' : undefined) })
}

// The language of embedded code: what the program reads, or from the name of
// the file a heredoc is written to. null for plain text.
function embeddedLanguage(code: EmbeddedCode): string | null {
  if (code.language) return code.language
  if (code.path) return languageOf(code.path)
  return null
}

// [first, …, last].
function range(first: number, last: number): number[] {
  return Array.from({ length: last - first + 1 }, (_, i) => first + i)
}
