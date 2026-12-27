import { createSignal, For, Show } from 'solid-js'
import type { PermissionOption, PermissionRequest } from '../chat.ts'
import { AttentionIcon } from './icons.tsx'
import PermissionPrompt from './PermissionPrompt.tsx'

interface Props {
  requests: PermissionRequest[]
  onResolve: (permissionId: string, optionId: string | null, reason?: string) => void
}

const optionOfKind = (request: PermissionRequest, kind: string): PermissionOption | undefined =>
  request.options.find((option) => option.kind === kind)

// The permission requests waiting for an answer.
//
// One request is shown in full, as PermissionPrompt. Several (for example
// from sub-agents running at once) are shown as compact rows: what asks, a
// one-line preview of the command, and Allow and Deny. Clicking a row opens
// the full prompt for it, with all of Kiro's options. "Allow all" and "Deny
// all" answer every request once, with each request's own one-time option, so
// later requests still ask.
export default function PermissionList(props: Props) {
  const [expanded, setExpanded] = createSignal<string | null>(null)

  const answerAll = (kind: 'allow_once' | 'reject_once') => {
    for (const request of props.requests) {
      const option = optionOfKind(request, kind)
      if (option) props.onResolve(request.permissionId, option.optionId)
    }
  }

  return (
    <Show
      when={props.requests.length > 1}
      fallback={
        <Show when={props.requests[0]} keyed>
          {(request) => (
            <PermissionPrompt
              request={request}
              onResolve={(optionId, reason) => props.onResolve(request.permissionId, optionId, reason)}
            />
          )}
        </Show>
      }
    >
      <div class="permission-list">
        <p class="permission-list-title">{props.requests.length} requests need your approval</p>

        <ul class="permission-list-rows">
          <For each={props.requests} keyed={(request) => request.permissionId}>
            {(request) => (
              <li class={['permission-row', { expanded: expanded() === request().permissionId }]}>
                <div class="permission-row-line">
                  <button
                    class="permission-row-toggle"
                    aria-expanded={expanded() === request().permissionId ? 'true' : 'false'}
                    onClick={() =>
                      setExpanded((open) => (open === request().permissionId ? null : request().permissionId))
                    }
                  >
                    <span class="permission-row-icon">
                      <AttentionIcon />
                    </span>
                    <span class="permission-row-title">
                      {request().agentName ? `${request().agentName}: ` : ''}
                      {request().command ? request().toolName ?? 'run command' : request().title}
                    </span>
                    <Show when={request().command}>
                      {(command) => <code class="permission-row-command">{command()}</code>}
                    </Show>
                  </button>
                  <Show when={optionOfKind(request(), 'allow_once')}>
                    {(option) => (
                      <button
                        class="permission-row-allow-button"
                        onClick={() => props.onResolve(request().permissionId, option().optionId)}
                      >
                        Allow
                      </button>
                    )}
                  </Show>
                  <Show when={optionOfKind(request(), 'reject_once')}>
                    {(option) => (
                      <button
                        class="permission-row-deny-button"
                        onClick={() => props.onResolve(request().permissionId, option().optionId)}
                      >
                        Deny
                      </button>
                    )}
                  </Show>
                </div>

                <Show when={expanded() === request().permissionId}>
                  <div class="permission-row-detail">
                    <PermissionPrompt
                      inline
                      request={request()}
                      onResolve={(optionId, reason) => props.onResolve(request().permissionId, optionId, reason)}
                    />
                  </div>
                </Show>
              </li>
            )}
          </For>
        </ul>

        <div class="permission-list-actions">
          <button class="permission-list-allow-all-button" onClick={() => answerAll('allow_once')}>
            Allow all ({props.requests.length})
          </button>
          <button class="permission-list-deny-all-button" onClick={() => answerAll('reject_once')}>
            Deny all
          </button>
        </div>
      </div>
    </Show>
  )
}
