// Copies text to the clipboard. The page is served from localhost, which
// browsers treat as secure, so the clipboard is available. Resolves to false
// if the browser refused, so a caller doesn't say it copied when it didn't.
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    return false
  }
}

// How long a button says "Copied" before it goes back to "Copy".
export const COPIED_MS = 1500
