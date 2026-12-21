import { createSignal, onSettled, Show } from 'solid-js'
import { listDirectories } from '../api.ts'
import Dialog from './Dialog.tsx'
import PathInput from './PathInput.tsx'

interface Props {
  // The folder to start in. Without it, the server's working directory is used.
  folder?: string
  // Creates the session. Throws if it fails; the error is shown in the dialog.
  onCreate: (cwd: string) => Promise<void>
  onClose: () => void
}

const withSlash = (path: string) => (path.endsWith('/') ? path : `${path}/`)

// Starts a session in a chosen working directory.
export default function NewSessionDialog(props: Props) {
  const [cwd, setCwd] = createSignal('')
  const [error, setError] = createSignal<string | null>(null)
  const [creating, setCreating] = createSignal(false)

  onSettled(() => {
    if (props.folder) {
      setCwd(withSlash(props.folder))
      return
    }
    listDirectories()
      .then((result) => {
        // Don't overwrite anything the user typed while this was loading.
        if (!cwd()) setCwd(withSlash(result.path))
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
    <Dialog title="New session" onClose={props.onClose}>
      <form
        class="new-session-dialog-form"
        onSubmit={(e) => {
          e.preventDefault()
          create()
        }}
      >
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
          <button class="new-session-dialog-cancel-button" type="button" onClick={() => props.onClose()}>
            Cancel
          </button>
          <button class="new-session-dialog-create-button" type="submit" disabled={creating() || !cwd().trim()}>
            {creating() ? 'Creating…' : 'Create'}
          </button>
        </div>
      </form>
    </Dialog>
  )
}
