import { createSignal } from 'solid-js'
import { COPIED_MS, copyText } from '../clipboard.ts'

interface Props {
  // The text to copy. A function is called when the button is clicked, for
  // text that isn't known until then (what is on the page).
  text: string | (() => string)
  label: string // for screen readers, and the tooltip
}

// Copies text to the clipboard, and says so for a moment.
export default function CopyButton(props: Props) {
  const [copied, setCopied] = createSignal(false)

  const copy = async () => {
    const text = typeof props.text === 'function' ? props.text() : props.text
    if (!(await copyText(text))) return
    setCopied(true)
    setTimeout(() => setCopied(false), COPIED_MS)
  }

  return (
    <button class="copy-button" aria-label={props.label} title={props.label} onClick={copy}>
      {copied() ? 'Copied' : 'Copy'}
    </button>
  )
}
