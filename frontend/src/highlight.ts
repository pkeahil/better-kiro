// Syntax highlighting with Shiki, for files the agent writes and for shell
// commands.
//
// Shiki uses the same grammars as VS Code (TextMate grammars). It reads the
// code with each language's grammar, splits it into tokens such as keywords and
// strings, and gives each token a color from a theme.
//
// What is loaded, and when:
// - This module itself is loaded only when the first file is shown (FileEdit
//   imports it with import()), so the page loads without it.
// - The core and the JavaScript regex engine are loaded once. The engine runs
//   the grammars' regular expressions with the browser's own RegExp, so there
//   is no WebAssembly file to download.
// - Each language's grammar, and the two themes, are separate files that Vite
//   splits out. A grammar is downloaded the first time a file of that type is
//   shown.
//
// Styling: every element gets its own class (see the transformer below), and
// the colors come as CSS variables for the light and the dark theme, so App.css
// picks one with prefers-color-scheme, like the rest of the app.

import type { Element, ElementContent } from 'hast'
import {
  createHighlighterCore,
  hastToHtml,
  type DecorationItem,
  type HighlighterCore,
  type ShikiTransformer,
} from 'shiki/core'
import { createJavaScriptRegexEngine } from 'shiki/engine/javascript'
import { bundledLanguages } from 'shiki/langs'
import { bundledThemes } from 'shiki/themes'
import type { FormattedCommand, Heredoc } from './shellFormat.ts'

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
  return highlighter
}

// Gives Shiki's elements this app's classes. lineClass, if given, adds a class
// to each line by its index, for the diff's added and removed lines.
function classes(lineClass?: (index: number) => string | undefined): ShikiTransformer {
  return {
    pre(node) {
      node.properties.class = 'code-view'
      delete node.properties.style // the background comes from App.css
      delete node.properties.tabindex
    },
    code(node) {
      node.properties.class = 'code-view-code'
    },
    line(node, line) {
      node.properties.class = 'code-view-line'
      const extra = lineClass?.(line - 1)
      if (extra) this.addClassToHast(node, extra)
    },
    span(node) {
      this.addClassToHast(node, 'code-view-token')
    },
  }
}

// Loads a language's grammar if it isn't yet, and returns the name to give
// Shiki: the language, or 'text' (plain text, always there) for null.
async function load(shiki: HighlighterCore, language: string | null): Promise<string> {
  if (!language) return 'text'
  if (!shiki.getLoadedLanguages().includes(language)) {
    await shiki.loadLanguage(bundledLanguages[language as keyof typeof bundledLanguages])
  }
  return language
}

// The code as a tree of HTML elements (hast): a <pre> with one element per
// line, with this app's classes.
async function toTree(
  code: string,
  language: string | null,
  lineClass?: (index: number) => string | undefined,
  decorations?: DecorationItem[],
) {
  const shiki = await getHighlighter()
  return shiki.codeToHast(code, {
    lang: await load(shiki, language),
    themes: { light: LIGHT_THEME, dark: DARK_THEME },
    defaultColor: false, // both themes as CSS variables: --shiki-light, --shiki-dark
    transformers: [classes(lineClass)],
    decorations,
  })
}

// The code as HTML, highlighted for the language of the file at path, or as
// plain text if path is null. Shiki escapes the code, so the result is safe to
// put in innerHTML.
export async function highlight(
  code: string,
  path: string | null,
  lineClass?: (index: number) => string | undefined,
): Promise<string> {
  return hastToHtml(await toTree(code, path === null ? null : languageOf(path), lineClass))
}

// Programs that read a heredoc as code, by the name they are run as.
const PROGRAM_LANGUAGES: [RegExp, string][] = [
  [/^python[\d.]*$/, 'python'],
  [/^(node|bun|deno)$/, 'javascript'],
  [/^(ts-node|tsx)$/, 'typescript'],
  [/^(bash|sh|zsh|dash)$/, 'shellscript'],
  [/^(ruby|perl|php|lua)$/, '$1'],
  [/^(psql|sqlite3|mysql|duckdb)$/, 'sql'],
]

// A heredoc's language: from the file it is written to, or else from the first
// word of its command that is a known program (so `uv run python -` and
// `sudo python3 -` work too). null for plain text.
function heredocLanguage(heredoc: Heredoc): string | null {
  if (heredoc.path) return languageOf(heredoc.path)
  for (const word of heredoc.program?.split(' ') ?? []) {
    for (const [pattern, language] of PROGRAM_LANGUAGES) {
      if (pattern.test(word)) return word.replace(pattern, language)
    }
  }
  return null
}

// The line elements of a tree from toTree, in order.
function linesOf(tree: Awaited<ReturnType<typeof toTree>>): Element[] {
  const pre = tree.children[0] as Element
  const code = pre.children[0] as Element
  return code.children.filter((child): child is Element => child.type === 'element')
}

// A shell command as HTML: the command highlighted as a shell script, each
// heredoc body in its own language (a Python script in `python3 - <<'EOF'` as
// Python), and a leading `cd <dir> &&` dimmed.
//
// The shell grammar would color a heredoc body as one string, so each body is
// highlighted on its own and its lines replace the command's lines there.
export async function highlightCommand(command: FormattedCommand): Promise<string> {
  const lines = command.text.split('\n')
  const heredocLines = new Set(command.heredocs.flatMap((h) => range(h.firstLine, h.lineCount)))
  const decorations: DecorationItem[] = command.dimmed
    ? [{ start: 0, end: command.dimmed, properties: { class: 'code-view-dimmed' } }]
    : []

  const tree = await toTree(
    command.text,
    'shellscript',
    (index) => (heredocLines.has(index) ? 'heredoc' : undefined),
    decorations,
  )
  const commandLines = linesOf(tree)

  for (const heredoc of command.heredocs) {
    const body = lines.slice(heredoc.firstLine, heredoc.firstLine + heredoc.lineCount).join('\n')
    const bodyLines = linesOf(await toTree(body, heredocLanguage(heredoc), () => 'heredoc'))
    bodyLines.forEach((line, i) => {
      const target = commandLines[heredoc.firstLine + i]
      if (target) target.children = line.children as ElementContent[]
    })
  }
  return hastToHtml(tree)
}

// [start, start + 1, …] with count numbers.
function range(start: number, count: number): number[] {
  return Array.from({ length: count }, (_, i) => start + i)
}
