// The conversations of the open tabs, kept up to date from the server.
// Connects the GatewayClient (the connection) to Solid (what the UI reads).
// Create it once, in the App component.
import { createSignal, createStore } from 'solid-js'
import { applyChanges, initialChatState, type ChatState } from './chat.ts'
import { GatewayClient, type ConnectionStatus } from './gateway.ts'

export interface SessionStream {
  chat: ChatState
  ready: boolean // the conversation has arrived, so the chat can be shown
}

type Streams = Record<string, SessionStream | undefined>

export function createStreams(
  url: string,
  // Called when the server reports a problem. session is null if it isn't about one session.
  onError: (session: string | null, code: string, message: string) => void,
) {
  const [streams, setStreams] = createStore<Streams>({})
  const [status, setStatus] = createSignal<ConnectionStatus>('closed')

  const client = new GatewayClient(url, {
    onStatus: (next) => setStatus(next),

    onSnapshot: (session, conversation) =>
      setStreams((all) => {
        const stream = all[session]
        if (!stream) return
        stream.chat = conversation
        stream.ready = true
      }),

    onChanges: (session, changes) =>
      setStreams((all) => {
        const stream = all[session]
        if (stream) applyChanges(stream.chat, changes)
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

    // Start following a session: its conversation arrives in streams[session].
    open: (session: string) => {
      setStreams((all) => {
        if (!all[session]) all[session] = { chat: initialChatState(), ready: false }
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
