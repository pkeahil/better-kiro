import { createMemo, createSignal, flush, For, Show } from 'solid-js'
import type { KiroCommand } from '../chat.ts'
import { optionOf } from '../configOptions.ts'
import {
  choiceEntries,
  entryLabel,
  firstHighlighted,
  isSettingCommand,
  menuEntries,
  resolveChoice,
  settingCommand,
  typedArgument,
  typedCommand,
  type CommandContext,
  type MenuEntry,
} from '../commands.ts'

interface Props {
  disabled: boolean
  // Kiro's commands for this session, shown in the "/" menu with the app's own.
  commands: KiroCommand[]
  // What the app's own commands can do.
  commandContext: CommandContext
  // Resolves to true if the message was sent. The text box is only cleared then,
  // so a failed send doesn't lose what the user typed.
  onSend: (text: string) => Promise<boolean>
}

// The message box at the bottom of the chat.
//
// Typing "/" at the start opens a menu of commands, filtered as you type.
// Up and Down move, Tab or Enter chooses, and Escape closes it. Choosing one
// of Kiro's commands puts "/name " in the box; choosing one of the app's
// commands runs it straight away.
//
// /model, /agent and /effort take a choice. Choosing one of those puts
// "/model " in the box, and the menu then lists the model choices. Typing
// narrows them. Enter changes the setting to the highlighted choice, and Tab
// completes its name in the box without changing anything yet, like a shell.
// If the menu is closed, Enter on "/model name" checks the name instead of
// sending it to the agent as a message, and says if it isn't one.
export default function Composer(props: Props) {
  const [draft, setDraft] = createSignal('')
  const [highlighted, setHighlighted] = createSignal(0)
  const [menuClosed, setMenuClosed] = createSignal(false) // closed with Escape
  // Something to tell the user, in place of the menu, until they type again.
  const [notice, setNotice] = createSignal<string | null>(null)
  let inputEl: HTMLTextAreaElement | undefined

  const entriesFor = (text: string): MenuEntry[] => {
    const argument = typedArgument(text)
    if (argument) {
      const command = settingCommand(argument.command)
      return command ? choiceEntries(command, props.commandContext.configOptions, argument.argument) : []
    }
    const typed = typedCommand(text)
    return typed === null ? [] : menuEntries(props.commands, typed, props.commandContext.configOptions)
  }

  const entries = createMemo(() => entriesFor(draft()))
  const menuOpen = () => !menuClosed() && notice() === null && entries().length > 0

  // Scrolls the menu so the row is in view. The menu scrolls when it has more
  // rows than fit (the models are about 25), and the arrow keys move the
  // highlight to rows that are out of view. Only done for the keyboard: for
  // the mouse, scrolling under the pointer would make the next row highlighted.
  const revealRow = (index: number) => {
    document.getElementById(`command-menu-${index}`)?.scrollIntoView({ block: 'nearest' })
  }

  const changeDraft = (value: string) => {
    const first = firstHighlighted(entriesFor(value))
    setDraft(value)
    setHighlighted(first)
    setMenuClosed(false)
    setNotice(null)
    // The list is new, and starts at the current choice, which can be far
    // down it. Show the rows now, so there is a row to scroll to.
    flush()
    revealRow(first)
  }

  // Changes a setting, unless the agent is working.
  const applyChoice = async (command: { optionId: string; noun: string }, value: string) => {
    if (props.commandContext.busy) {
      setNotice(`Wait for the current turn to finish before changing the ${command.noun}.`)
      return
    }
    changeDraft('')
    // Already the current one: nothing to change.
    if (optionOf(props.commandContext.configOptions, command.optionId)?.currentValue === value) return
    await props.commandContext.setConfigOption(command.optionId, value)
  }

  const choose = (entry: MenuEntry | undefined) => {
    if (!entry) return
    switch (entry.source) {
      case 'app':
        if (entry.unavailable) {
          setNotice(entry.unavailable)
        } else if (isSettingCommand(entry.command)) {
          changeDraft(`/${entry.name} `) // the menu then lists its choices
          inputEl?.focus()
        } else {
          changeDraft('')
          entry.command.run(props.commandContext)
        }
        break
      case 'kiro':
        changeDraft(`/${entry.name} `)
        inputEl?.focus()
        break
      case 'choice':
        applyChoice(entry.command, entry.value)
        break
      case 'notice':
        break // nothing to choose
    }
  }

  // Tab: put the highlighted choice's name in the box, to be applied with
  // Enter. For anything else it is the same as choosing.
  const complete = (entry: MenuEntry | undefined) => {
    if (entry?.source === 'choice') {
      changeDraft(`/${entry.command.name} ${entry.name}`)
      inputEl?.focus()
    } else {
      choose(entry)
    }
  }

  // Enter in the box with "/model something" in it and no menu to choose from.
  // Returns true if it was handled, so the text isn't sent to the agent.
  const sendSettingCommand = (text: string): boolean => {
    const match = /^\/(\S+)(?:\s+([\s\S]*))?$/.exec(text)
    const command = match && settingCommand(match[1])
    if (!match || !command) return false

    const typed = (match[2] ?? '').trim()
    if (!typed) {
      changeDraft(`/${command.name} `) // show the choices
      return true
    }
    const result = resolveChoice(command, props.commandContext.configOptions, typed)
    if ('error' in result) setNotice(result.error)
    else applyChoice(command, result.choice.value)
    return true
  }

  const send = async () => {
    const text = draft().trim()
    if (!text) return
    // Before the busy check, so these say why they didn't work.
    if (sendSettingCommand(text)) return
    if (props.disabled) return
    if (await props.onSend(text)) changeDraft('')
  }

  const onKeyDown = (e: KeyboardEvent) => {
    if (menuOpen()) {
      const count = entries().length
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault()
        const next = (highlighted() + (e.key === 'ArrowDown' ? 1 : -1) + count) % count
        setHighlighted(next)
        revealRow(next)
        return
      }
      if (e.key === 'Tab') {
        e.preventDefault()
        complete(entries()[highlighted()])
        return
      }
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault()
        choose(entries()[highlighted()])
        return
      }
      if (e.key === 'Escape') {
        e.preventDefault()
        setMenuClosed(true)
        return
      }
    }
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      send()
    }
  }

  return (
    <form
      class="composer"
      onSubmit={(e) => {
        e.preventDefault()
        send()
      }}
    >
      <Show when={notice()}>
        {(message) => (
          <p class="composer-notice" role="status">
            {message()}
          </p>
        )}
      </Show>

      <Show when={menuOpen()}>
        <ul class="command-menu" id="command-menu" role="listbox" aria-label="Commands">
          <For each={entries()}>
            {(entry, index) => (
              <li
                id={`command-menu-${index()}`}
                class={[
                  'command-menu-item',
                  {
                    highlighted: index() === highlighted(),
                    unavailable: entry.source === 'app' && !!entry.unavailable,
                    inert: entry.source === 'notice',
                  },
                ]}
                role="option"
                aria-selected={index() === highlighted() ? 'true' : 'false'}
                aria-disabled={entry.source === 'notice' || (entry.source === 'app' && !!entry.unavailable) ? 'true' : 'false'}
                // Keep focus in the text box, so typing continues to work.
                onMouseDown={(e) => e.preventDefault()}
                onMouseEnter={() => setHighlighted(index())}
                onClick={() => choose(entry)}
              >
                <span class="command-menu-item-name">
                  {entry.source === 'choice' || entry.source === 'notice' ? '' : '/'}
                  {entry.name}
                </span>
                <Show when={entryLabel(entry)}>
                  <span class="command-menu-item-label">{entryLabel(entry)}</span>
                </Show>
                <span class="command-menu-item-description">{entry.description}</span>
              </li>
            )}
          </For>
        </ul>
      </Show>

      <textarea
        class="composer-input"
        rows="2"
        placeholder="Message Kiro (Enter to send, Shift+Enter for a new line, / for commands)"
        role="combobox"
        aria-expanded={menuOpen() ? 'true' : 'false'}
        aria-controls="command-menu"
        aria-activedescendant={menuOpen() ? `command-menu-${highlighted()}` : undefined}
        value={draft()}
        onInput={(e) => changeDraft(e.currentTarget.value)}
        onKeyDown={onKeyDown}
        ref={(el) => (inputEl = el)}
      />
      <button class="composer-send-button" type="submit" disabled={props.disabled}>
        Send
      </button>
    </form>
  )
}
