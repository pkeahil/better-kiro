// Lays out a parsed shell command over several lines so it is easier to read
// (formatShell), and finds the parts of a command that are shown differently
// (analyzeShell): code in another language, in a heredoc or in quotes, and a
// leading `cd <dir> &&`.
//
// Words are copied from the original text using the parser's positions, so
// quoting and escapes stay exactly as the agent wrote them. Only line breaks
// and indentation change. Every line break is either a shell line continuation
// (` \`) or one that a loop, `if`, `case`, `{ }` or `( )` allows.
//
// Rules:
// - Separate statements (`a; b`) go on separate lines.
// - A statement that fits in MAX_WIDTH characters stays on one line, unless it
//   contains a loop, `if`, `case` or group that is laid out (next rule).
// - A loop, `if`, `{ }` or `( )` is laid out over several lines, with its body
//   indented, when it is too long or its body has more than one statement. A
//   `case` is laid out when it is too long or has more than one pattern.
// - A longer chain of `&&`, `||`, `|` or `|&` puts each step on its own line,
//   starting with its operator.
// - A longer single command puts each flag on its own line. Values after a
//   flag (`--exclude-dir x`, `-e pattern`) stay on the flag's line.
// - Statements that already span several lines (heredocs included), and
//   commands containing comments, are shown unchanged.
//
// This file only formats and reads parse trees. Parsing happens in shell.ts,
// so this can be tested without loading the WebAssembly parser.
import type {
  BinaryCmd,
  CallExpr,
  CaseClause,
  Command,
  File,
  ForClause,
  FuncDecl,
  IfClause,
  Redirect,
  Stmt,
  WhileClause,
  Word,
} from 'sh-syntax'
import { inlineCode, stdinLanguage } from './shellLanguages.ts'

const MAX_WIDTH = 80
const INDENT = '  '
const CONTINUE = ' \\\n'

// sh-syntax operator values (from its operators.js, which isn't imported so
// that this file doesn't pull in the parser).
const OPERATORS: Record<number, string> = { 11: '&&', 12: '||', 13: '|', 14: '|&' }
const PIPES = new Set([13, 14])
const AND = 11
const CASE_OPERATORS: Record<number, string> = { 35: ';;', 36: ';&', 37: ';;&', 38: ';|' }
const HEREDOCS = new Set([71, 72]) // << and <<-
const WRITES = new Set([63, 64, 69]) // >, >> and >|

// Code in another language inside a command, as character positions in its
// text: a heredoc's body, or a quoted argument such as `-c 'print(1)'`.
export interface EmbeddedCode {
  start: number
  end: number
  // A heredoc's body, which is whole lines, as opposed to code in quotes.
  block: boolean
  // Its language, when the program that reads it says (`python3 -c`).
  language?: string
  // The file a heredoc is written to (`cat > a.py <<EOF`), whose name says
  // the language.
  path?: string
}

export interface CommandParts {
  // How many characters at the start are a `cd <dir>` (and the ` &&` after
  // it, on the same line) to show dimmed. 0 if the command doesn't start so.
  dimmed: number
  embedded: EmbeddedCode[]
}

// A command as it is shown: laid out, with its parts.
export interface FormattedCommand extends CommandParts {
  text: string
}

// The parser's positions count UTF-8 bytes, not JavaScript string characters,
// so text is cut from the encoded bytes.
type Slice = (node: { start: number; end: number }) => string

function makeSlice(source: string): Slice {
  const bytes = new TextEncoder().encode(source)
  const decoder = new TextDecoder()
  return (node) => decoder.decode(bytes.subarray(node.start, node.end))
}

export function formatShell(source: string, file: File): string {
  if (hasComments(file)) return source
  const slice = makeSlice(source)
  return file.stmts.map((stmt) => formatStmt(stmt, slice)).join('\n')
}

// The parts of a command shown differently, from its parse tree. Run on the
// text as it is shown (after formatShell, parsed again), so the positions are
// in that text.
export function analyzeShell(text: string, file: File): CommandParts {
  const slice = makeSlice(text)
  const embedded: EmbeddedCode[] = []

  const visit = (node: unknown) => {
    if (Array.isArray(node)) return node.forEach(visit)
    if (!node || typeof node !== 'object') return
    if ((node as { type?: string }).type === 'Stmt') {
      const stmt = node as Stmt
      for (const redirect of stmt.redirs) {
        const heredoc = heredocOf(stmt, redirect, slice)
        if (heredoc) embedded.push(heredoc)
      }
      if (stmt.cmd?.type === 'CallExpr') embedded.push(...quotedCodeOf(stmt.cmd, slice))
    }
    Object.values(node).forEach(visit)
  }
  visit(file.stmts)

  embedded.sort((a, b) => a.start - b.start)
  return { dimmed: dimmedLength(file, slice, text), embedded }
}

// ---- Statements -------------------------------------------------------------

// A statement's text, without its trailing `;`. Each statement gets its own
// line here, so the `;` is dropped. The parser reports line 0 when there is
// none, and uses the same field for a background `&`, which must be kept.
function originalText(stmt: Stmt, slice: Slice): string {
  const hasSemicolon = stmt.semicolon.line > 0 && !stmt.background
  const end = hasSemicolon ? stmt.semicolon.offset : stmt.end
  return slice({ start: stmt.start, end }).trimEnd()
}

function formatStmt(stmt: Stmt, slice: Slice): string {
  const original = originalText(stmt, slice)
  if (original.includes('\n')) return original

  const cmd = stmt.cmd
  const tooLong = original.length > MAX_WIDTH
  let body: string | null = null

  if (cmd && isCompound(cmd)) {
    if (!tooLong && !hasLongBody(cmd)) return original
    body = formatCompound(cmd, slice)
    // The statement's redirects come after the closing word (`done < file`).
    if (body !== null && stmt.redirs.length > 0) body += ' ' + stmt.redirs.map(slice).join(' ')
  } else if (cmd?.type === 'BinaryCmd') {
    if (!tooLong && !chainHasLayout(cmd)) return original
    body = formatChain(cmd, slice, tooLong)
  } else if (cmd?.type === 'CallExpr') {
    if (!tooLong) return original
    body = formatCall(cmd, stmt, slice)
  }
  if (body === null) return original

  // A chain's redirects belong to its last step, and formatCall includes a
  // command's own, so only compounds add them above.
  return (stmt.negated ? '! ' : '') + body + (stmt.background ? ' &' : '')
}

// ---- Chains: a && b, a | b ----------------------------------------------------

// `a && b || c` or `a | b | c`. When split, one step per line, each starting
// with its operator. When not (a short chain with a loop in it), the steps
// stay on one line and only the loop is laid out.
function formatChain(cmd: BinaryCmd, slice: Slice, split: boolean): string | null {
  const steps = flattenChain(cmd)
  if (!steps) return null

  const [first, ...rest] = steps
  let text = formatStmt(first.stmt, slice)
  for (const step of rest) {
    const next = `${OPERATORS[step.op]} ${formatStmt(step.stmt, slice)}`
    text += split ? CONTINUE + indent(next) : ' ' + next
  }
  return text
}

interface ChainStep {
  op: number // operator before this step. Unused for the first step.
  stmt: Stmt
}

// The parser nests `a && b && c` as ((a && b) && c). This turns it back into a
// flat list. Pipes and `&&`/`||` are kept at separate levels, so in
// `a | b && c` the pipe `a | b` is one step of the `&&` chain.
function flattenChain(cmd: BinaryCmd): ChainStep[] | null {
  const isPipe = PIPES.has(cmd.op)
  const steps: ChainStep[] = []

  const visit = (stmt: Stmt | null, op: number): boolean => {
    if (!stmt) return false
    const inner = stmt.cmd
    const sameLevel =
      inner?.type === 'BinaryCmd' &&
      PIPES.has(inner.op) === isPipe &&
      !stmt.negated &&
      !stmt.background &&
      stmt.redirs.length === 0
    if (sameLevel) {
      return visit(inner.x, op) && visit(inner.y, inner.op)
    }
    steps.push({ op, stmt })
    return true
  }

  return visit(cmd.x, 0) && visit(cmd.y, cmd.op) ? steps : null
}

// Whether a step of the chain (at any level) is a loop or other compound that
// gets laid out even when short.
function chainHasLayout(cmd: BinaryCmd): boolean {
  return [cmd.x, cmd.y].some((stmt) => !!stmt && needsLayout(stmt))
}

// ---- Single commands ----------------------------------------------------------

// `grep -rn "x" --include=* -I . 2>/dev/null`: one flag per line.
function formatCall(cmd: CallExpr, stmt: Stmt, slice: Slice): string | null {
  if (cmd.args.length === 0) return null
  const [name, ...args] = cmd.args

  // First line: variable assignments, the command name and its first argument.
  const groups: string[][] = [[...cmd.assigns.map(slice), slice(name)]]
  args.forEach((arg, i) => {
    const text = slice(arg)
    const startsNewLine = i > 0 && text.startsWith('-')
    if (startsNewLine) groups.push([text])
    else groups[groups.length - 1].push(text)
  })
  for (const redirect of stmt.redirs) groups.push([slice(redirect)])

  if (groups.length === 1) return null
  const [first, ...rest] = groups.map((group) => group.join(' '))
  return [first, ...rest.map(indent)].join(CONTINUE)
}

// ---- Loops, if, case and groups ---------------------------------------------------

type Compound = ForClause | WhileClause | IfClause | CaseClause | FuncDecl | Extract<Command, { type: 'Block' | 'Subshell' }>

function isCompound(cmd: Command): cmd is Compound {
  return ['ForClause', 'WhileClause', 'IfClause', 'CaseClause', 'FuncDecl', 'Block', 'Subshell'].includes(cmd.type)
}

// Whether it is laid out even when it fits on one line: its body has more
// than one statement, a case has more than one pattern, or something in its
// body is laid out (a loop in a loop).
function hasLongBody(cmd: Compound): boolean {
  const long = (stmts: Stmt[]) => stmts.length > 1 || stmts.some(needsLayout)
  switch (cmd.type) {
    case 'ForClause':
    case 'WhileClause':
      return long(cmd.do)
    case 'IfClause':
      for (let clause: IfClause | null = cmd; clause; clause = clause.else) {
        if (long(clause.then)) return true
      }
      return false
    case 'CaseClause':
      return cmd.items.length > 1 || cmd.items.some((item) => long(item.stmts))
    case 'FuncDecl':
      return !!cmd.body && needsLayout(cmd.body)
    case 'Block':
    case 'Subshell':
      return long(cmd.stmts)
  }
}

// Whether a statement is a compound, or a chain with one, that is laid out
// even when it fits on one line.
function needsLayout(stmt: Stmt): boolean {
  const cmd = stmt.cmd
  if (!cmd) return false
  if (cmd.type === 'BinaryCmd') return chainHasLayout(cmd)
  return isCompound(cmd) && hasLongBody(cmd)
}

function formatCompound(cmd: Compound, slice: Slice): string | null {
  switch (cmd.type) {
    case 'ForClause': {
      if (cmd.braces || !cmd.loop) return null // zsh's `for x in y { }`
      const keyword = cmd.select ? 'select' : 'for'
      return [`${keyword} ${slice(cmd.loop)}; do`, body(cmd.do, slice), 'done'].join('\n')
    }
    case 'WhileClause': {
      const keyword = cmd.until ? 'until' : 'while'
      return [`${keyword} ${inline(cmd.cond, slice)}; do`, body(cmd.do, slice), 'done'].join('\n')
    }
    case 'IfClause': {
      const lines = [`if ${inline(cmd.cond, slice)}; then`, body(cmd.then, slice)]
      // An `elif` is an IfClause in `else`, with a condition. A plain `else`
      // is one without.
      for (let clause = cmd.else; clause; clause = clause.else) {
        if (clause.cond.length > 0) lines.push(`elif ${inline(clause.cond, slice)}; then`)
        else lines.push('else')
        lines.push(body(clause.then, slice))
      }
      lines.push('fi')
      return lines.join('\n')
    }
    case 'CaseClause': {
      if (cmd.braces || !cmd.word) return null // mksh's `case x { }`
      const lines = [`case ${slice(cmd.word)} in`]
      for (const item of cmd.items) {
        const patterns = item.patterns.map(slice).join(' | ') + ')'
        const op = CASE_OPERATORS[item.op] ?? ';;'
        const single = item.stmts.length === 1 ? formatStmt(item.stmts[0], slice) : null
        // One short statement stays on the pattern's line: `a) echo A ;;`.
        if (single !== null && !single.includes('\n') && patterns.length + single.length < MAX_WIDTH) {
          lines.push(indent(`${patterns} ${single} ${op}`))
        } else {
          lines.push(indent(patterns), indent(body(item.stmts, slice)), indent(INDENT + op))
        }
      }
      lines.push('esac')
      return lines.join('\n')
    }
    case 'FuncDecl': {
      if (!cmd.body || !cmd.name) return null
      const name = (cmd.rsrvWord ? 'function ' : '') + slice(cmd.name) + (cmd.parens ? '()' : '')
      return `${name} ${formatStmt(cmd.body, slice)}`
    }
    case 'Block':
      return ['{', body(cmd.stmts, slice), '}'].join('\n')
    case 'Subshell':
      return ['(', body(cmd.stmts, slice), ')'].join('\n')
  }
}

// A body: each statement formatted, on its own lines, indented.
function body(stmts: Stmt[], slice: Slice): string {
  return stmts.map((stmt) => indent(formatStmt(stmt, slice))).join('\n')
}

// A condition, kept on one line: `while read -r a; do`.
function inline(stmts: Stmt[], slice: Slice): string {
  return stmts.map((stmt) => originalText(stmt, slice)).join('; ')
}

// ---- Code in another language -------------------------------------------------

// A position in the text, in characters. The parser's are in UTF-8 bytes.
function charOffset(slice: Slice, offset: number): number {
  return slice({ start: 0, end: offset }).length
}

// A command's words, with whole-word quotes removed: `'a b'` -> `a b`.
function wordsOf(call: CallExpr, slice: Slice): string[] {
  return call.args.map((arg) => unquote(slice(arg)))
}

function heredocOf(stmt: Stmt, redirect: Redirect, slice: Slice): EmbeddedCode | null {
  if (!HEREDOCS.has(redirect.op) || !redirect.hdoc) return null
  // The parser's range for the body ends after the closing delimiter's line,
  // so the body is every line of it but the last.
  const lines = slice(redirect.hdoc).split('\n').slice(0, -1)
  if (lines.length === 0) return null

  const start = charOffset(slice, redirect.hdoc.start)
  const heredoc: EmbeddedCode = { start, end: start + lines.join('\n').length, block: true }
  const write = stmt.redirs.find((other) => WRITES.has(other.op) && other.word)
  const words = stmt.cmd?.type === 'CallExpr' ? wordsOf(stmt.cmd, slice) : []

  // tee writes to its argument; its own output is often sent to /dev/null.
  if (words[0] === 'tee' && words[1] && !words[1].startsWith('-')) heredoc.path = words[1]
  else if (write?.word && slice(write.word) !== '/dev/null') heredoc.path = unquote(slice(write.word))
  else {
    const language = stdinLanguage(words)
    if (language) heredoc.language = language
  }
  return heredoc
}

// Arguments that are code, such as the script in `python3 -c '…'`. Only
// arguments that are one quoted string, or one plain word, are used; the
// quotes are left out of the range.
function quotedCodeOf(call: CallExpr, slice: Slice): EmbeddedCode[] {
  const found = inlineCode(wordsOf(call, slice))
  if (!found) return []
  return found.indexes.flatMap((index) => {
    const range = codeRange(call.args[index])
    if (!range) return []
    const start = charOffset(slice, range.start)
    const end = charOffset(slice, range.end)
    return end > start ? [{ start, end, block: false, language: found.language }] : []
  })
}

function codeRange(word: Word): { start: number; end: number } | null {
  if (word.parts.length !== 1) return null
  const part = word.parts[0]
  if (part.type === 'Lit') return { start: word.start, end: word.end }
  // Not $'…' or $"…", whose quotes start one character later.
  if ((part.type === 'SglQuoted' || part.type === 'DblQuoted') && !part.dollar) {
    return { start: word.start + 1, end: word.end - 1 }
  }
  return null
}

// 'a b' or "a b" -> a b. Only whole-word quotes; enough for paths and names.
function unquote(word: string): string {
  return /^(['"]).*\1$/s.test(word) ? word.slice(1, -1) : word
}

// ---- A leading cd -------------------------------------------------------------------

// Kiro often starts commands with `cd <dir> &&`. That part is shown dimmed so
// the command itself stands out. The formatted text starts with that step
// unchanged, so its length is the original's.
function dimmedLength(file: File, slice: Slice, text: string): number {
  const cmd = file.stmts[0]?.cmd
  if (cmd?.type !== 'BinaryCmd' || PIPES.has(cmd.op)) return 0
  const steps = flattenChain(cmd)
  if (!steps || steps.length < 2 || steps[1].op !== AND) return 0
  const first = steps[0].stmt
  const call = first.cmd
  if (call?.type !== 'CallExpr' || first.redirs.length > 0) return 0
  if (call.args.length !== 2 || slice(call.args[0]) !== 'cd') return 0

  const length = originalText(first, slice).length
  // Include the ` &&` when it follows on the same line.
  return text.startsWith(' &&', length) ? length + 3 : length
}

// ---- Helpers ------------------------------------------------------------------------

// Indents every line of a block. The block only contains line breaks this file
// inserted (statements with their own line breaks are never reformatted), so
// this never changes the contents of a quoted string.
function indent(block: string): string {
  return INDENT + block.replace(/\n/g, '\n' + INDENT)
}

function hasComments(node: unknown): boolean {
  if (Array.isArray(node)) return node.some(hasComments)
  if (node && typeof node === 'object') {
    if ((node as { type?: string }).type === 'Comment') return true
    return Object.values(node).some(hasComments)
  }
  return false
}
