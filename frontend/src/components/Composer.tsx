import { createMemo, createSignal, For, Show } from 'solid-js'
import type { KiroCommand } from '../chat.ts'
import { entryLabel, menuEntries, typedCommand, type CommandContext, type MenuEntry } from '../commands.ts'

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
export default function Composer(props: Props) {
  const [draft, setDraft] = createSignal('')
  const [highlighted, setHighlighted] = createSignal(0)
  const [menuClosed, setMenuClosed] = createSignal(false) // closed with Escape
  let inputEl: HTMLTextAreaElement | undefined

  const entries = createMemo(() => {
    const typed = typedCommand(draft())
    return typed === null ? [] : menuEntries(props.commands, typed)
  })
  const menuOpen = () => !menuClosed() && entries().length > 0

  const changeDraft = (value: string) => {
    setDraft(value)
    setHighlighted(0)
    setMenuClosed(false)
  }

  const choose = (entry: MenuEntry | undefined) => {
    if (!entry) return
    if (entry.source === 'app') {
      changeDraft('')
      entry.command.run(props.commandContext)
    } else {
      changeDraft(`/${entry.name} `)
      inputEl?.focus()
    }
  }

  const send = async () => {
    const text = draft().trim()
    if (!text || props.disabled) return
    if (await props.onSend(text)) changeDraft('')
  }

  const onKeyDown = (e: KeyboardEvent) => {
    if (menuOpen()) {
      const count = entries().length
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault()
        setHighlighted((index) => (index + (e.key === 'ArrowDown' ? 1 : -1) + count) % count)
        return
      }
      if (e.key === 'Tab' || (e.key === 'Enter' && !e.shiftKey)) {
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
      <Show when={menuOpen()}>
        <ul class="command-menu" id="command-menu" role="listbox" aria-label="Commands">
          <For each={entries()}>
            {(entry, index) => (
              <li
                id={`command-menu-${index()}`}
                class={['command-menu-item', { highlighted: index() === highlighted() }]}
                role="option"
                aria-selected={index() === highlighted() ? 'true' : 'false'}
                // Keep focus in the text box, so typing continues to work.
                onMouseDown={(e) => e.preventDefault()}
                onMouseEnter={() => setHighlighted(index())}
                onClick={() => choose(entry)}
              >
                <span class="command-menu-item-name">/{entry.name}</span>
                <span class="command-menu-item-label">{entryLabel(entry)}</span>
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
