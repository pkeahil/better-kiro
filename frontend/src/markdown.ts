// Converts the agent's markdown into HTML for display.
//
// Safety: the agent's text can contain content copied from files or web pages,
// so it is treated as untrusted. With `html: false`, any HTML in the text is
// shown as text, not run. markdown-it also refuses javascript:, vbscript:,
// file: and (non-image) data: links.
//
// Styling: every element gets its own class (listed in CLASSES), so App.css can
// style each one without selectors that depend on nesting.
import MarkdownIt, { type Token } from 'markdown-it'

const md = new MarkdownIt({ html: false, linkify: true })

// Token type -> class added to the element it renders.
const CLASSES: Record<string, string> = {
  paragraph_open: 'md-paragraph',
  bullet_list_open: 'md-bullet-list',
  ordered_list_open: 'md-ordered-list',
  list_item_open: 'md-list-item',
  blockquote_open: 'md-blockquote',
  hr: 'md-rule',
  table_open: 'md-table',
  th_open: 'md-table-header-cell',
  td_open: 'md-table-cell',
  link_open: 'md-link',
  code_inline: 'md-inline-code',
  strong_open: 'md-bold',
  em_open: 'md-italic',
  s_open: 'md-strikethrough',
  image: 'md-image',
}

function addClasses(tokens: Token[]): void {
  for (const token of tokens) {
    if (token.type === 'heading_open') {
      token.attrJoin('class', `md-heading md-${token.tag}`) // md-h1 ... md-h6
    } else if (CLASSES[token.type]) {
      token.attrJoin('class', CLASSES[token.type])
    }
    if (token.type === 'link_open') {
      // Open links in a new tab so clicking one doesn't navigate away from the chat.
      token.attrSet('target', '_blank')
      token.attrSet('rel', 'noopener noreferrer')
    }
    if (token.children) addClasses(token.children)
  }
}

md.core.ruler.push('add_classes', (state) => {
  addClasses(state.tokens)
})

// Code blocks. The default renderer puts classes on <code> and leaves <pre> bare,
// so both are replaced here. Each block is in a frame with a Copy button, which
// Markdown.tsx makes work by listening for clicks on it (COPY_BUTTON_CLASS).
export const COPY_BUTTON_CLASS = 'md-code-copy-button'

function renderCodeBlock(code: string, language: string): string {
  const languageAttr = language ? ` data-language="${md.utils.escapeHtml(language)}"` : ''
  return (
    `<div class="md-code-block-frame">` +
    `<button class="${COPY_BUTTON_CLASS}" type="button" aria-label="Copy code">Copy</button>` +
    `<pre class="md-code-block"${languageAttr}><code class="md-code-block-code">${md.utils.escapeHtml(code)}</code></pre>` +
    `</div>\n`
  )
}

md.renderer.rules.fence = (tokens, idx) => {
  const token = tokens[idx]
  const language = token.info.trim().split(/\s+/)[0] ?? ''
  return renderCodeBlock(token.content, language)
}

md.renderer.rules.code_block = (tokens, idx) => renderCodeBlock(tokens[idx].content, '')

export function renderMarkdown(text: string): string {
  return md.render(text)
}
