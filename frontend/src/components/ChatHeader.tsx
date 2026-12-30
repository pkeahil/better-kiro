import { Show } from 'solid-js'
import type { ConnectionStatus } from '../gateway.ts'
import { CloseIcon, InfoIcon } from './icons.tsx'

interface Props {
  status: ConnectionStatus
  busy: boolean
  cwd: string | undefined // the session's working directory
  onStop: () => void
  onShowInfo: () => void
  onClose: () => void
}

const STATUS_LABELS: Record<ConnectionStatus, string> = {
  connecting: 'Connecting…',
  connected: 'Connected',
  reconnecting: 'Reconnecting…',
  closed: 'Disconnected',
}

// The bar above the messages: connection status and the session's directory
// on the left; a Stop button while the agent works, a button for the
// session's details, and a close button, on the right.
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
