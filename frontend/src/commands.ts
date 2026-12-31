// The commands offered in the message box's "/" menu.
//
// There are two kinds:
// - The app's own commands, listed in APP_COMMANDS below. They run in the page
//   and are never sent to Kiro. To add one, add an entry to the list. If it
//   opens a dialog, add the dialog's name to AppDialog and show it in ChatView.
//   Some take an argument that is one of a session's settings (/model, /agent
//   and /effort): after "/model " the menu lists the choices, which filter as
//   you type, and choosing one changes the setting.
// - Kiro's commands (its skills and custom agents), which arrive with each
//   session's conversation. Choosing one puts "/name " in the message box,
//   and sending it runs the command, as the ACP spec describes.
import type { ConfigChoice, ConfigOption, KiroCommand } from './chat.ts'
import { optionOf, rateLabel } from './configOptions.ts'

// A dialog an app command can open.
export type AppDialog = 'usage' | 'session' | 'context'

// What an app command can do.
export interface CommandContext {
  openDialog: (dialog: AppDialog) => void
  // The session's settings, which /model, /agent and /effort choose from.
  configOptions: ConfigOption[]
  // True while the agent works. The settings can't be changed then.
  busy: boolean
  // Changes a setting. Resolves to true if it was changed.
  setConfigOption: (optionId: string, value: string) => Promise<boolean>
}

// A command that runs something in the page.
interface ActionCommand {
  name: string
  description: string
  run: (context: CommandContext) => void
}

// A command whose argument is one of the session's settings.
interface SettingCommand {
  name: string
  description: string
  optionId: string // Kiro's id for the setting
  noun: string // what it is called in messages: "model"
  // Said when the session doesn't have the setting (the effort of a model
  // that has none).
  missing: string
}

export type AppCommand = ActionCommand | SettingCommand

export const isSettingCommand = (command: AppCommand): command is SettingCommand => 'optionId' in command

export const APP_COMMANDS: AppCommand[] = [
  {
    name: 'usage',
    description: 'Show your plan and how many credits you have used',
    run: (context) => context.openDialog('usage'),
  },
  {
    name: 'model',
    description: 'Choose the model for this session',
    optionId: 'model',
    noun: 'model',
    missing: "This session's settings haven't loaded yet.",
  },
  {
    name: 'agent',
    description: 'Choose the agent for this session',
    optionId: 'mode',
    noun: 'agent',
    missing: "This session's settings haven't loaded yet.",
  },
  {
    name: 'effort',
    description: 'Choose how much effort the model puts in',
    optionId: 'effortLevel',
    noun: 'effort level',
    missing: "This model doesn't have effort levels. Choose one that does with /model.",
  },
]

// One row in the "/" menu.
export type MenuEntry =
  | {
      source: 'app'
      name: string
      description: string
      command: AppCommand
      // Set when the command can't be used now. It is shown greyed, and this
      // is said when it is chosen.
      unavailable?: string
    }
  | { source: 'kiro'; name: string; description: string; command: KiroCommand }
  // A choice for a setting, after "/model ".
  | {
      source: 'choice'
      command: SettingCommand
      name: string
      value: string
      description: string
      current: boolean
    }
  // A row that can't be chosen: what to do when nothing matches.
  | { source: 'notice'; name: string; description: string }

// The menu shows when the message box starts with "/" and the name hasn't
// been finished with a space yet. Returns the typed name, or null.
export function typedCommand(draft: string): string | null {
  const match = /^\/(\S*)$/.exec(draft)
  return match ? match[1] : null
}

// After the name and a space: the command's name and what was typed after it,
// on the same line, or null.
export function typedArgument(draft: string): { command: string; argument: string } | null {
  const match = /^\/(\S+) ([^\n]*)$/.exec(draft)
  return match ? { command: match[1], argument: match[2] } : null
}

export function settingCommand(name: string): SettingCommand | undefined {
  const command = APP_COMMANDS.find((candidate) => candidate.name === name)
  return command && isSettingCommand(command) ? command : undefined
}

// The entries whose name starts with what was typed, app commands first.
// An app command hides a Kiro command with the same name. A setting command
// whose setting the session doesn't have is marked unavailable.
export function menuEntries(kiroCommands: KiroCommand[], typed: string, options: ConfigOption[]): MenuEntry[] {
  const prefix = typed.toLowerCase()
  const appNames = new Set(APP_COMMANDS.map((command) => command.name))

  const app: MenuEntry[] = APP_COMMANDS.map((command) => ({
    source: 'app',
    name: command.name,
    description: command.description,
    command,
    unavailable: isSettingCommand(command) && !optionOf(options, command.optionId) ? command.missing : undefined,
  }))
  const kiro: MenuEntry[] = kiroCommands
    .filter((command) => !appNames.has(command.name))
    .map((command) => ({ source: 'kiro', name: command.name, description: command.description, command }))

  return [...app, ...kiro].filter((entry) => entry.name.toLowerCase().startsWith(prefix))
}

// What a choice says beside its name: for a model what it costs and whether it
// has effort levels, then Kiro's own description.
function choiceDescription(choice: ConfigChoice): string {
  return [
    choice.rate !== undefined ? `${rateLabel(choice.rate)} credits` : '',
    choice.hasEffort ? 'effort levels' : '',
    choice.description ?? '',
  ]
    .filter(Boolean)
    .join(' · ')
}

const matches = (choice: ConfigChoice, text: string) =>
  choice.name.toLowerCase().includes(text) || choice.value.toLowerCase().includes(text)

// The choices of a setting command whose name or value has what was typed in
// it. If none does, one row that says so.
export function choiceEntries(command: SettingCommand, options: ConfigOption[], typed: string): MenuEntry[] {
  const option = optionOf(options, command.optionId)
  if (!option) return [{ source: 'notice', name: command.missing, description: '' }]

  const text = typed.trim().toLowerCase()
  const found = option.options.filter((choice) => matches(choice, text))
  if (found.length === 0) {
    return [{ source: 'notice', name: `No ${command.noun} matches "${typed.trim()}"`, description: '' }]
  }
  return found.map((choice) => ({
    source: 'choice',
    command,
    name: choice.name,
    value: choice.value,
    description: choiceDescription(choice),
    current: choice.value === option.currentValue,
  }))
}

// Which entry is highlighted when the list appears: the current choice, so
// Enter on an empty list changes nothing and the arrows start from there.
export function firstHighlighted(entries: MenuEntry[]): number {
  const index = entries.findIndex((entry) => entry.source === 'choice' && entry.current)
  return index === -1 ? 0 : index
}

// What was typed after a setting command, as one of its choices: an exact name
// or value, or else the only choice that has the text in it. Otherwise says why not.
export function resolveChoice(
  command: SettingCommand,
  options: ConfigOption[],
  typed: string,
): { choice: ConfigChoice } | { error: string } {
  const option = optionOf(options, command.optionId)
  if (!option) return { error: command.missing }

  const text = typed.trim().toLowerCase()
  const exact = option.options.find((choice) => choice.name.toLowerCase() === text || choice.value.toLowerCase() === text)
  if (exact) return { choice: exact }

  const found = option.options.filter((choice) => matches(choice, text))
  if (found.length === 1) return { choice: found[0] }
  if (found.length === 0) return { error: `No ${command.noun} matches "${typed.trim()}". Type /${command.name} and a space to see them.` }
  const names = found.slice(0, 4).map((choice) => choice.name).join(', ')
  return { error: `"${typed.trim()}" matches several: ${names}${found.length > 4 ? ', …' : ''}. Be more specific, or pick one from the list.` }
}

// A short label for an entry's kind, shown next to its name. Empty for none.
export function entryLabel(entry: MenuEntry): string {
  switch (entry.source) {
    case 'app':
      return entry.unavailable ? 'unavailable' : 'app'
    case 'kiro':
      return entry.command.type === 'custom-agent' ? 'agent' : (entry.command.type ?? 'kiro')
    case 'choice':
      return entry.current ? 'current' : ''
    case 'notice':
      return ''
  }
}
