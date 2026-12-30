import { createSignal } from 'solid-js'

// How long "Copied" stays before the button goes back to "Copy".
const COPIED_MS = 1500

// Copies text to the clipboard. The page is served from localhost, which
// browsers treat as secure, so the clipboard is available.
export default function CopyButton(props: { text: string; label: string }) {
  const [copied, setCopied] = createSignal(false)

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(props.text)
    } catch {
      return // the browser refused; nothing was copied, so don't say it was
    }
    setCopied(true)
    setTimeout(() => setCopied(false), COPIED_MS)
  }

  return (
    <button class="copy-button" aria-label={props.label} onClick={copy}>
      {copied() ? 'Copied' : 'Copy'}
    </button>
  )
}
