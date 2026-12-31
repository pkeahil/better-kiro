import { Show } from 'solid-js'
import type { ConnectionStatus } from '../gateway.ts'
import type { ContextUsage } from '../chat.ts'
import ContextChip from './ContextChip.tsx'
import { CloseIcon, InfoIcon } from './icons.tsx'

interface Props {
  status: ConnectionStatus
  busy: boolean
  cwd: string | undefined // the session's working directory
  settings: string // "model · agent · effort", empty if not known
  context: ContextUsage | null
  sessionCredits: number | null
  onStop: () => void
  onShowInfo: () => void
  onShowContext: () => void
  onClose: () => void
}

const STATUS_LABELS: Record<ConnectionStatus, string> = {
  connecting: 'Connecting…',
  connected: 'Connected',
  reconnecting: 'Reconnecting…',
  closed: 'Disconnected',
}

// The bar above the messages: connection status and the session's directory
// on the left; on the right, the session's model, agent and effort, how full
// its context is and what it has cost, a Stop button while the agent works, a
// button for the session's details, and a close button.
export default function ChatHeader(props: Props) {
  return (
    <header class="chat-header">
      <span class={['connection-dot', props.status]} />
      <span class="connection-label">{STATUS_LABELS[props.status]}</span>
      <Show when={props.cwd}>
        <span class="chat-header-separator">·</span>
        <span class="chat-header-path" title={props.cwd}>
          {props.cwd}
        </span>
      </Show>

      <span class="chat-header-actions">
        <Show when={props.settings}>
          <button
            class="chat-header-settings-button"
            title="The model, agent and effort of this session. Click to change them"
            onClick={() => props.onShowInfo()}
          >
            {props.settings}
          </button>
        </Show>
        <Show when={props.context}>
          {(context) => (
            <ContextChip context={context()} sessionCredits={props.sessionCredits} onClick={() => props.onShowContext()} />
          )}
        </Show>
        <Show when={props.busy}>
          <span class="busy-label">Working…</span>
          <button class="stop-button" onClick={() => props.onStop()}>
            Stop
          </button>
        </Show>
        <button
          class="chat-header-info-button"
          aria-label="Session details"
          title="Session details"
          onClick={() => props.onShowInfo()}
        >
          <InfoIcon />
        </button>
        <button
          class="chat-header-close-button"
          aria-label="Close session"
          title="Close (the session stays in the sidebar, and keeps running if it's working)"
          onClick={() => props.onClose()}
        >
          <CloseIcon />
        </button>
      </span>
    </header>
  )
}
