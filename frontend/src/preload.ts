// Downloads what showing a tool call needs (the shell parser, Shiki and the
// shell grammar) a moment after the page has loaded, so the first row the user
// opens doesn't wait for the download. Everything is kept in the background:
// nothing here is needed to show the page.

// How long after the page has loaded to start, so the download doesn't compete
// with the page's own requests.
const DELAY_MS = 1500

export function preloadHighlighting(): void {
  const start = () =>
    setTimeout(() => {
      // One after the other, so the two downloads don't slow each other down.
      import('./shell.ts')
        .then(({ preloadParser }) => preloadParser())
        .then(() => import('./highlight.ts'))
        .then(({ preloadHighlighter }) => preloadHighlighter())
        .catch(() => {}) // not needed to show anything; each is loaded again on use
    }, DELAY_MS)

  if (document.readyState === 'complete') start()
  else window.addEventListener('load', start, { once: true })
}
