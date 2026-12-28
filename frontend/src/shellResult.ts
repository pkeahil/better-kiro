// Kiro reports a shell command's result as text in this shape:
//
//   Output:
//   <what the command printed>
//
//
//   Exit Code: 0
//
// splitShellResult takes that apart, so the page can show what was printed
// and the exit code on their own. Text in any other shape is returned as it
// is, with no exit code, so nothing is lost if Kiro changes the format.

export interface ShellResult {
  printed: string
  exitCode: number | null
}

const SHELL_RESULT = /^Output:\n?([\s\S]*?)\s*Exit Code: (-?\d+)\s*$/

export function splitShellResult(text: string): ShellResult {
  const match = SHELL_RESULT.exec(text)
  if (!match) return { printed: text, exitCode: null }
  return { printed: match[1].replace(/\s+$/, ''), exitCode: Number(match[2]) }
}
