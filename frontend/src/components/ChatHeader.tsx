import { Show } from 'solid-js'

interface Props {
  connected: boolean
  busy: boolean
  cwd: string | undefined // the session's working directory
  onStop: () => void
}

// The bar above the messages: connection status, the session's directory,
// and a Stop button while the agent works.
export default function ChatHeader(props: Props) {
  return (
    <header class="chat-header">
      <span class={['connection-dot', { connected: props.connected }]} />
      <span class="connection-label">{props.connected ? 'Connected' : 'Disconnected'}</span>
      <Show when={props.cwd}>
        <span class="chat-header-separator">·</span>
        <span class="chat-header-path" title={props.cwd}>
          {props.cwd}
        </span>
      </Show>
      <Show when={props.busy}>
        <span class="busy-label">Working…</span>
        <button class="stop-button" onClick={() => props.onStop()}>
          Stop
        </button>
      </Show>
    </header>
  )
}
