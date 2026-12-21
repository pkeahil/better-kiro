import { For } from 'solid-js'
import type { PermissionRequest } from '../chat.ts'

interface Props {
  request: PermissionRequest
  // optionId is null when the user cancels.
  onResolve: (optionId: string | null) => void
}

// Asks the user to approve or reject a tool call.
export default function PermissionPrompt(props: Props) {
  return (
    <div class="permission-prompt">
      <p class="permission-title">{props.request.title}</p>
      <For each={props.request.options}>
        {(option) => (
          <button class="permission-option-button" onClick={() => props.onResolve(option.optionId)}>
            {option.name}
          </button>
        )}
      </For>
      <button class="permission-cancel-button" onClick={() => props.onResolve(null)}>
        Cancel
      </button>
    </div>
  )
}
