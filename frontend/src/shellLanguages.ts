// Which programs read code in another language, and where in their command
// line it is. Used to highlight heredoc bodies (`python3 - <<'EOF'`) and code
// in quotes (`python3 -c 'print(1)'`) in that language.
//
// Language names are Shiki's. Words are a command's arguments with whole-word
// quotes removed, and the program as its base name (`/usr/bin/python3` ->
// `python3`).

interface Program {
  name: RegExp
  language: string
  // Flags whose next argument is code: `python3 -c CODE`.
  codeFlags?: string[]
  // Otherwise, which argument is code. 'first' is the first one that isn't a
  // flag (`jq '.a'`), 'second' the second (`sqlite3 db.sqlite 'SELECT 1'`),
  // and a word means the one after that subcommand (`deno eval CODE`).
  codeArgument?: 'first' | 'second' | { after: string }
  // Flags that take values, so those values aren't taken for the code:
  // `awk -F, '{print $1}'`. The number is how many values each takes.
  valueFlags?: Record<string, number>
}

const PROGRAMS: Program[] = [
  { name: /^python[\d.]*$/, language: 'python', codeFlags: ['-c'] },
  { name: /^(node|bun)$/, language: 'javascript', codeFlags: ['-e', '-p', '--eval', '--print'] },
  { name: /^deno$/, language: 'javascript', codeArgument: { after: 'eval' } },
  { name: /^(ts-node|tsx)$/, language: 'typescript', codeFlags: ['-e', '-p', '--eval', '--print'] },
  { name: /^(bash|sh|zsh|dash)$/, language: 'shellscript', codeFlags: ['-c'] },
  { name: /^ruby$/, language: 'ruby', codeFlags: ['-e'] },
  { name: /^perl$/, language: 'perl', codeFlags: ['-e', '-E'] },
  { name: /^php$/, language: 'php', codeFlags: ['-r'] },
  { name: /^lua$/, language: 'lua', codeFlags: ['-e'] },
  { name: /^osascript$/, language: 'applescript', codeFlags: ['-e'] },
  { name: /^(pwsh|powershell)$/, language: 'powershell', codeFlags: ['-c', '-Command'] },
  { name: /^(psql|duckdb)$/, language: 'sql', codeFlags: ['-c', '--command'] },
  { name: /^mysql$/, language: 'sql', codeFlags: ['-e', '--execute'] },
  { name: /^sqlite3$/, language: 'sql', codeArgument: 'second', valueFlags: { '-cmd': 1, '-separator': 1 } },
  {
    name: /^jq$/,
    language: 'jq',
    codeArgument: 'first',
    valueFlags: { '--arg': 2, '--argjson': 2, '--slurpfile': 2, '--rawfile': 2, '--indent': 1 },
  },
  { name: /^g?awk$/, language: 'awk', codeArgument: 'first', valueFlags: { '-F': 1, '-v': 1 } },
]

const programName = (word: string) => word.split('/').pop() ?? word

// The first word that is a known program, so wrappers before it are skipped:
// `uv run python`, `sudo python3`, `env X=1 node`.
function findProgram(words: string[]): { program: Program; index: number } | null {
  for (let index = 0; index < words.length; index++) {
    const name = programName(words[index])
    const program = PROGRAMS.find((candidate) => candidate.name.test(name))
    if (program) return { program, index }
  }
  return null
}

// The language a program reads its standard input as, for a heredoc fed to it:
// `python3 - <<'EOF'`. null if none is known.
export function stdinLanguage(words: string[]): string | null {
  return findProgram(words)?.program.language ?? null
}

// The indexes of the words that are code, and their language:
// `python3 -c 'print(1)'` -> [2], 'python'. null if there is none.
export function inlineCode(words: string[]): { indexes: number[]; language: string } | null {
  const found = findProgram(words)
  if (!found) return null
  const { program, index: start } = found
  const indexes: number[] = []

  if (program.codeFlags) {
    for (let i = start + 1; i < words.length - 1; i++) {
      if (program.codeFlags.includes(words[i])) indexes.push(i + 1)
    }
  } else if (program.codeArgument) {
    let positional = 0
    let afterSubcommand = false
    for (let i = start + 1; i < words.length; i++) {
      const word = words[i]
      if (program.valueFlags?.[word] !== undefined) {
        i += program.valueFlags[word]
        continue
      }
      if (word.startsWith('-')) continue
      if (typeof program.codeArgument === 'object') {
        if (afterSubcommand) {
          indexes.push(i)
          break
        }
        afterSubcommand = word === program.codeArgument.after
        continue
      }
      positional++
      if ((program.codeArgument === 'first' && positional === 1) || (program.codeArgument === 'second' && positional === 2)) {
        indexes.push(i)
        break
      }
    }
  }
  return indexes.length > 0 ? { indexes, language: program.language } : null
}
