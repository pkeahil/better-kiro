import { COPIED_MS, copyText } from '../clipboard.ts'
import { COPY_BUTTON_CLASS, renderMarkdown } from '../markdown.ts'

interface Props {
  text: string
  class: string // the element's own class, for its look
}

// Copies a code block's code when its Copy button is clicked. The buttons are
// part of the HTML that renderMarkdown makes, so one listener on the whole
// text handles them all.
async function copyCode(event: MouseEvent) {
  const target = event.target
  if (!(target instanceof Element)) return
  const button = target.closest(`.${COPY_BUTTON_CLASS}`)
  const code = button?.nextElementSibling?.textContent
  if (!button || code == null) return

  if (!(await copyText(code))) return
  button.textContent = 'Copied'
  setTimeout(() => (button.textContent = 'Copy'), COPIED_MS)
}

// The agent's markdown, shown as HTML, with a Copy button on each code block.
export default function Markdown(props: Props) {
  // renderMarkdown escapes any HTML in the text, so innerHTML is safe here.
  return <div class={props.class} innerHTML={renderMarkdown(props.text)} onClick={copyCode} />
}
