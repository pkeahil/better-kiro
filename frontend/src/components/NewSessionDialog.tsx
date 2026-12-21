import { createSignal, onSettled, Show } from 'solid-js'
import { listDirectories } from '../api.ts'
import PathInput from './PathInput.tsx'

interface Props {
  // Creates the session. Throws if it fails; the error is shown in the dialog.
  onCreate: (cwd: string) => Promise<void>
  onClose: () => void
}

// A modal for starting a session in a chosen working directory. It opens with
// the server's own working directory filled in.
//
// It uses the browser's <dialog> element, which provides the backdrop, closes
// on Escape and keeps keyboard focus inside the dialog.
export default function NewSessionDialog(props: Props) {
  const [cwd, setCwd] = createSignal('')
  const [error, setError] = createSignal<string | null>(null)
  const [creating, setCreating] = createSignal(false)
  let dialogEl: HTMLDialogElement | undefined

  onSettled(() => {
    dialogEl?.showModal()
    listDirectories()
      .then((result) => {
        // Don't overwrite anything the user typed while this was loading.
        if (!cwd()) setCwd(result.path.endsWith('/') ? result.path : `${result.path}/`)
      })
      .catch(() => {}) // the field just starts empty
  })

  const create = async () => {
    setCreating(true)
    setError(null)
    try {
      await props.onCreate(cwd().trim())
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setCreating(false)
    }
  }

  return (
    <dialog class="new-session-dialog" ref={(el) => (dialogEl = el)} onClose={() => props.onClose()}>
      <form
        class="new-session-dialog-form"
        onSubmit={(e) => {
          e.preventDefault()
          create()
        }}
      >
        <h2 class="new-session-dialog-title">New session</h2>

        <label class="new-session-dialog-label" for="new-session-cwd">
          Working directory
        </label>
        <PathInput
          id="new-session-cwd"
          value={cwd()}
          onChange={(value) => {
            setCwd(value)
            setError(null)
          }}
        />
        <p class="new-session-dialog-hint">Tab completes a folder. Backspace after a / goes up one folder.</p>

        <Show when={error()}>
          <p class="new-session-dialog-error">{error()}</p>
        </Show>

        <div class="new-session-dialog-actions">
          <button class="new-session-dialog-cancel-button" type="button" onClick={() => dialogEl?.close()}>
            Cancel
          </button>
          <button class="new-session-dialog-create-button" type="submit" disabled={creating() || !cwd().trim()}>
            {creating() ? 'Creating…' : 'Create'}
          </button>
        </div>
      </form>
    </dialog>
  )
}
