// The conversations of the open tabs, kept up to date from the server's event
// stream. Connects the GatewayClient (the connection) to Solid (what the UI
// reads). Create it once, in the App component.
import { createSignal, createStore } from 'solid-js'
import { applyEvent, initialChatState, type ChatState } from './chat.ts'
import { GatewayClient, type ConnectionStatus } from './gateway.ts'

export interface SessionStream {
  chat: ChatState
  epoch: string | null // the epoch of the server's copy these events come from
  ready: boolean // the history has finished arriving, so the chat can be shown
}

export function createStreams(
  url: string,
  // Called when the server reports a problem. session is null if it isn't about one session.
  onError: (session: string | null, code: string, message: string) => void,
) {
  const [streams, setStreams] = createStore<Record<string, SessionStream | undefined>>({})
  const [status, setStatus] = createSignal<ConnectionStatus>('closed')

  const client = new GatewayClient(url, {
    onStatus: (next) => setStatus(next),

    onSubscribed: (session, epoch, fromStart) =>
      setStreams((all) => {
        const stream = all[session]
        if (!stream) return
        stream.epoch = epoch
        if (fromStart) {
          // The copy of the conversation we had is out of date, or we had none.
          stream.chat = initialChatState()
          stream.ready = false
        }
      }),

    onEvent: (session, event) =>
      setStreams((all) => {
        const stream = all[session]
        if (stream) applyEvent(stream.chat, event)
      }),

    onCaughtUp: (session) =>
      setStreams((all) => {
        const stream = all[session]
        if (stream) stream.ready = true
      }),

    onError,
  })

  return {
    // Each open tab's conversation, by session id. Read it like a plain object.
    streams,
    // The state of the connection, shared by all tabs.
    status,

    start: () => client.connect(),
    stop: () => client.close(),
    retryNow: () => client.retryNow(),

    // Start following a session: its events arrive in streams[session].
    open: (session: string) => {
      setStreams((all) => {
        if (!all[session]) all[session] = { chat: initialChatState(), epoch: null, ready: false }
      })
      client.subscribe(session)
    },

    // Stop following a session and drop its saved conversation.
    close: (session: string) => {
      client.unsubscribe(session)
      setStreams((all) => {
        delete all[session]
      })
    },
  }
}
