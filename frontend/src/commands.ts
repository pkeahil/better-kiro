// The commands offered in the message box's "/" menu.
//
// There are two kinds:
// - The app's own commands, listed in APP_COMMANDS below. They run in the page
//   and are never sent to Kiro. To add one, add an entry to the list. If it
//   opens a dialog, add the dialog's name to AppDialog and show it in ChatView.
// - Kiro's commands (its skills and custom agents), which arrive with each
//   session's conversation. Choosing one puts "/name " in the message box,
//   and sending it runs the command, as the ACP spec describes.
import type { KiroCommand } from './chat.ts'

// A dialog an app command can open.
export type AppDialog = 'usage' | 'session'

// What an app command can do.
export interface CommandContext {
  openDialog: (dialog: AppDialog) => void
}

export interface AppCommand {
  name: string
  description: string
  run: (context: CommandContext) => void
}

export const APP_COMMANDS: AppCommand[] = [
  {
    name: 'usage',
    description: 'Show your plan and how many credits you have used',
    run: (context) => context.openDialog('usage'),
  },
]

// One row in the "/" menu.
export type MenuEntry =
  | { source: 'app'; name: string; description: string; command: AppCommand }
  | { source: 'kiro'; name: string; description: string; command: KiroCommand }

// The menu shows when the message box starts with "/" and the name hasn't
// been finished with a space yet. Returns the typed name, or null.
export function typedCommand(draft: string): string | null {
  const match = /^\/(\S*)$/.exec(draft)
  return match ? match[1] : null
}

// The entries whose name starts with what was typed, app commands first.
// An app command hides a Kiro command with the same name.
export function menuEntries(kiroCommands: KiroCommand[], typed: string): MenuEntry[] {
  const prefix = typed.toLowerCase()
  const appNames = new Set(APP_COMMANDS.map((command) => command.name))

  const app: MenuEntry[] = APP_COMMANDS.map((command) => ({
    source: 'app',
    name: command.name,
    description: command.description,
    command,
  }))
  const kiro: MenuEntry[] = kiroCommands
    .filter((command) => !appNames.has(command.name))
    .map((command) => ({ source: 'kiro', name: command.name, description: command.description, command }))

  return [...app, ...kiro].filter((entry) => entry.name.toLowerCase().startsWith(prefix))
}

// A short label for an entry's kind, shown next to its name.
export function entryLabel(entry: MenuEntry): string {
  if (entry.source === 'app') return 'app'
  if (entry.command.type === 'custom-agent') return 'agent'
  return entry.command.type ?? 'kiro'
}
