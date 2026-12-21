import { createEffect, createMemo, createSignal, For, Show } from 'solid-js'
import { listDirectories } from '../api.ts'

interface Props {
  id: string // for the <label for=...> in the parent
  value: string
  onChange: (value: string) => void
}

const MAX_SUGGESTIONS = 50

// Splits "/a/b/par" into the folder being looked in ("/a/b/") and the
// partly typed name after it ("par").
function splitPath(value: string) {
  const slash = value.lastIndexOf('/')
  return { folder: value.slice(0, slash + 1), partial: value.slice(slash + 1) }
}

// A text field for a folder path, with a dropdown of the folders inside the
// folder typed so far.
//
// - Typing after a "/" filters the dropdown. Hidden folders (".git") only
//   show once the typed name starts with ".".
// - Tab, or a click, completes the highlighted folder and adds "/", which
//   lists that folder's subfolders. Up and Down move the highlight.
// - Backspace right after a "/" removes the whole last folder, going up one
//   level. Anywhere else it deletes one character as usual.
// - Escape closes the dropdown.
export default function PathInput(props: Props) {
  const [listing, setListing] = createSignal({ folder: '', names: [] as string[] })
  const [highlighted, setHighlighted] = createSignal(0)
  const [open, setOpen] = createSignal(false)
  const cache = new Map<string, Promise<string[]>>()
  let listEl: HTMLUListElement | undefined

  const parts = createMemo(() => splitPath(props.value))

  // Load the folder's subfolders when the typed folder changes. A response for
  // a folder the user has already moved away from is ignored.
  createEffect(
    () => parts().folder,
    (folder) => {
      if (!folder) return
      let names = cache.get(folder)
      if (!names) {
        names = listDirectories(folder)
          .then((result) => result.directories)
          .catch(() => []) // an invalid path just has no suggestions
        cache.set(folder, names)
      }
      names.then((list) => {
        if (splitPath(props.value).folder === folder) setListing({ folder, names: list })
      })
    },
  )

  const suggestions = createMemo(() => {
    const { folder, partial } = parts()
    if (listing().folder !== folder) return []
    const typed = partial.toLowerCase()
    const showHidden = partial.startsWith('.')
    return listing()
      .names.filter((name) => (showHidden || !name.startsWith('.')) && name.toLowerCase().startsWith(typed))
      .slice(0, MAX_SUGGESTIONS)
  })

  const dropdownVisible = () => open() && suggestions().length > 0
  const listId = () => `${props.id}-suggestions`

  const change = (value: string) => {
    props.onChange(value)
    setHighlighted(0)
    setOpen(true)
  }

  const complete = (name: string) => change(parts().folder + name + '/')

  const moveHighlight = (step: number) => {
    const count = suggestions().length
    setHighlighted((index) => (index + step + count) % count)
    // The list re-renders on the next frame; then keep the highlight in view.
    requestAnimationFrame(() => listEl?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' }))
  }

  const onKeyDown = (event: KeyboardEvent) => {
    const input = event.currentTarget as HTMLInputElement
    const value = props.value

    if (dropdownVisible() && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
      event.preventDefault()
      moveHighlight(event.key === 'ArrowDown' ? 1 : -1)
    } else if (dropdownVisible() && event.key === 'Tab' && !event.shiftKey) {
      event.preventDefault()
      complete(suggestions()[highlighted()])
    } else if (dropdownVisible() && event.key === 'Escape') {
      event.preventDefault() // close the dropdown, not the dialog around it
      setOpen(false)
    } else if (event.key === 'Backspace') {
      const cursorAtEnd = input.selectionStart === value.length && input.selectionEnd === value.length
      const withoutSlash = value.slice(0, -1)
      const previousSlash = withoutSlash.lastIndexOf('/')
      if (cursorAtEnd && value.endsWith('/') && previousSlash >= 0) {
        event.preventDefault()
        change(withoutSlash.slice(0, previousSlash + 1))
      }
    }
  }

  return (
    <div class="path-input">
      <input
        id={props.id}
        class="path-input-field"
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={dropdownVisible() ? "true" : "false"}
        aria-controls={listId()}
        aria-activedescendant={dropdownVisible() ? `${listId()}-${highlighted()}` : undefined}
        autocomplete="off"
        spellcheck={false}
        value={props.value}
        onInput={(e) => change(e.currentTarget.value)}
        onKeyDown={onKeyDown}
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
      />
      <Show when={dropdownVisible()}>
        <ul class="path-input-suggestions" id={listId()} role="listbox" ref={(el) => (listEl = el)}>
          <For each={suggestions()}>
            {(name, index) => (
              <li
                id={`${listId()}-${index()}`}
                class={['path-input-suggestion', { highlighted: index() === highlighted() }]}
                role="option"
                aria-selected={index() === highlighted() ? "true" : "false"}
                // mousedown would move focus off the input and close the
                // dropdown before the click lands, so it is cancelled.
                onMouseDown={(e) => e.preventDefault()}
                onMouseEnter={() => setHighlighted(index())}
                onClick={() => complete(name)}
              >
                {name}/
              </li>
            )}
          </For>
        </ul>
      </Show>
    </div>
  )
}
