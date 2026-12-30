import { createSignal } from 'solid-js'
import { COPIED_MS, copyText } from '../clipboard.ts'

// Copies text to the clipboard, and says so for a moment.
export default function CopyButton(props: { text: string; label: string }) {
  const [copied, setCopied] = createSignal(false)

  const copy = async () => {
    if (!(await copyText(props.text))) return
    setCopied(true)
    setTimeout(() => setCopied(false), COPIED_MS)
  }

  return (
    <button class="copy-button" aria-label={props.label} onClick={copy}>
      {copied() ? 'Copied' : 'Copy'}
    </button>
  )
}
