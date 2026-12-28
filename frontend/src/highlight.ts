// Syntax highlighting for files the agent writes, with Shiki.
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

import { createHighlighterCore, type HighlighterCore, type ShikiTransformer } from 'shiki/core'
import { createJavaScriptRegexEngine } from 'shiki/engine/javascript'
import { bundledLanguages } from 'shiki/langs'
import { bundledThemes } from 'shiki/themes'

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

// The code as HTML: a <pre> with one element per line, highlighted for the
// language of the file at path, or as plain text if path is null. Shiki
// escapes the code, so the result is safe to put in innerHTML.
export async function highlight(
  code: string,
  path: string | null,
  lineClass?: (index: number) => string | undefined,
): Promise<string> {
  const shiki = await getHighlighter()
  const language = path === null ? null : languageOf(path)
  let lang = 'text' // Shiki's name for plain text, always available
  if (language) {
    if (!shiki.getLoadedLanguages().includes(language)) {
      await shiki.loadLanguage(bundledLanguages[language as keyof typeof bundledLanguages])
    }
    lang = language
  }
  return shiki.codeToHtml(code, {
    lang,
    themes: { light: LIGHT_THEME, dark: DARK_THEME },
    defaultColor: false, // both themes as CSS variables: --shiki-light, --shiki-dark
    transformers: [classes(lineClass)],
  })
}
