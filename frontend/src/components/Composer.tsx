import { createSignal } from 'solid-js'

interface Props {
  disabled: boolean
  // Resolves to true if the message was sent. The text box is only cleared then,
  // so a failed send doesn't lose what the user typed.
  onSend: (text: string) => Promise<boolean>
}

// The message box at the bottom of the chat.
export default function Composer(props: Props) {
  const [draft, setDraft] = createSignal('')

  const send = async () => {
    const text = draft().trim()
    if (!text || props.disabled) return
    if (await props.onSend(text)) setDraft('')
  }

  return (
    <form
      class="composer"
      onSubmit={(e) => {
        e.preventDefault()
        send()
      }}
    >
      <textarea
        class="composer-input"
        rows="2"
        placeholder="Message Kiro (Enter to send, Shift+Enter for a new line)"
        value={draft()}
        onInput={(e) => setDraft(e.currentTarget.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault()
            send()
          }
        }}
      />
      <button class="composer-send-button" type="submit" disabled={props.disabled}>
        Send
      </button>
    </form>
  )
}
