// Lays out a parsed shell command over several lines so it is easier to read.
//
// Words are copied from the original text using the parser's positions, so
// quoting and escapes stay exactly as the agent wrote them. Only the line
// breaks change, and every break is a valid shell line continuation (` \`).
//
// Rules:
// - Separate statements (`a; b`) go on separate lines.
// - A statement that fits in MAX_WIDTH characters stays on one line.
// - A longer chain of `&&`, `||`, `|` or `|&` puts each step on its own line,
//   starting with its operator.
// - A longer single command puts each flag on its own line. Values after a
//   flag (`--exclude-dir x`, `-e pattern`) stay on the flag's line.
// - Statements that already span several lines, and commands containing
//   comments, are shown unchanged.
//
// This file only formats. Parsing happens in shell.ts, so this can be tested
// without loading the WebAssembly parser.
import type { BinaryCmd, CallExpr, File, Stmt } from 'sh-syntax'

const MAX_WIDTH = 80
const INDENT = '  '
const CONTINUE = ' \\\n'

// sh-syntax BinCmdOperator values.
const OPERATORS: Record<number, string> = { 11: '&&', 12: '||', 13: '|', 14: '|&' }
const PIPES = new Set([13, 14])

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

function formatStmt(stmt: Stmt, slice: Slice): string {
  // A statement's text includes its trailing `;`. Each statement gets its own
  // line here, so the `;` is dropped. The parser reports line 0 when there is
  // none, and uses the same field for a background `&`, which must be kept.
  const hasSemicolon = stmt.semicolon.line > 0 && !stmt.background
  const end = hasSemicolon ? stmt.semicolon.offset : stmt.end
  const original = slice({ start: stmt.start, end }).trimEnd()
  if (original.length <= MAX_WIDTH || original.includes('\n')) return original

  let body: string | null = null
  if (stmt.cmd?.type === 'BinaryCmd') body = formatChain(stmt.cmd, slice)
  if (stmt.cmd?.type === 'CallExpr') body = formatCall(stmt.cmd, stmt, slice)
  if (body === null) return original

  // A chain's redirects belong to its last step, so only call commands have
  // redirects at this level, and formatCall already includes them.
  return (stmt.negated ? '! ' : '') + body + (stmt.background ? ' &' : '')
}

// `a && b || c` or `a | b | c`: one step per line, each starting with its operator.
function formatChain(cmd: BinaryCmd, slice: Slice): string | null {
  const steps = flattenChain(cmd)
  if (!steps) return null

  const [first, ...rest] = steps
  const lines = [formatStmt(first.stmt, slice)]
  for (const step of rest) {
    lines.push(indent(`${OPERATORS[step.op]} ${formatStmt(step.stmt, slice)}`))
  }
  return lines.join(CONTINUE)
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
