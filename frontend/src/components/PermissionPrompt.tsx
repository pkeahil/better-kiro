import { createMemo, createSignal, For, Show } from 'solid-js'
import type { PermissionRequest } from '../chat.ts'
import FileEdit from './FileEdit.tsx'
import ShellCommand from './ShellCommand.tsx'

interface Props {
  request: PermissionRequest
  // optionId is null when the user cancels. reason is set when the user
  // declines with "Deny with reason…".
  onResolve: (optionId: string | null, reason?: string) => void
  // Shown inside the list of several requests, without its own frame.
  inline?: boolean
}

// Asks the user to approve or reject a tool call.
//
// The buttons are the options the agent offered, plus "Deny with reason…".
// That one is not a new option: it sends the agent's own one-time reject
// option together with the user's text, which Kiro passes on to the agent.
// It is hidden if the agent offered no one-time reject option.
export default function PermissionPrompt(props: Props) {
  const [writingReason, setWritingReason] = createSignal(false)
  const [reason, setReason] = createSignal('')

  const rejectOption = createMemo(() => props.request.options.find((option) => option.kind === 'reject_once'))

  const sendReason = () => {
    const option = rejectOption()
    const text = reason().trim()
    if (option && text) props.onResolve(option.optionId, text)
  }

  // Kiro's title is often the command itself. When the command is shown
  // below, a title that repeats it is replaced with a question.
  const title = createMemo(() => {
    const { title, command } = props.request
    return command && title.trim() === command.trim() ? 'Run this command?' : title
  })

  return (
    <div class={props.inline ? 'permission-prompt-inline' : 'permission-prompt'}>
      <p class="permission-title">
        {title()}
        <Show when={props.request.toolName}>
          <span class="permission-tool-name">{props.request.toolName}</span>
        </Show>
      </p>

      <Show when={props.request.agentName}>
        {(name) => <p class="permission-agent">Requested by sub-agent {name()}</p>}
      </Show>

      <Show when={props.request.command}>
        {(command) => (
          <div class="permission-command">
            <ShellCommand command={command()} />
          </div>
        )}
      </Show>

      {/* Shown as text, not a link: the address is the agent's choice, so
          clicking it shouldn't be one step away. */}
      <Show when={props.request.url}>
        {(url) => <p class="permission-url">{url()}</p>}
      </Show>

      {/* What a file tool would write or change. Whether a file already
          exists isn't known yet, so a new file isn't shown in green. */}
      <Show when={props.request.edit}>
        {(edit) => (
          <div class="permission-edit">
            <FileEdit edit={edit()} isNew={false} />
          </div>
        )}
      </Show>

      <Show
        when={writingReason()}
        fallback={
          <>
            <For each={props.request.options}>
              {(option) => (
                <button class="permission-option-button" onClick={() => props.onResolve(option.optionId)}>
                  {option.name}
                </button>
              )}
            </For>
            <Show when={rejectOption()}>
              <button class="permission-reason-button" onClick={() => setWritingReason(true)}>
                Deny with reason…
              </button>
            </Show>
            <button class="permission-cancel-button" onClick={() => props.onResolve(null)}>
              Cancel
            </button>
          </>
        }
      >
        <form
          class="permission-reason-form"
          onSubmit={(e) => {
            e.preventDefault()
            sendReason()
          }}
        >
          <input
            class="permission-reason-input"
            placeholder="Why are you declining? Kiro sees this with the denial."
            value={reason()}
            onInput={(e) => setReason(e.currentTarget.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') setWritingReason(false)
            }}
            // A ref runs before the element is on the page, so focus it on the next frame.
            ref={(el) => requestAnimationFrame(() => el.focus())}
          />
          <button class="permission-reason-send-button" type="submit" disabled={!reason().trim()}>
            Deny
          </button>
          <button class="permission-reason-back-button" type="button" onClick={() => setWritingReason(false)}>
            Back
          </button>
        </form>
      </Show>
    </div>
  )
}
