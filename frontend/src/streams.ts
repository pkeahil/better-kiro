// The conversations of the open tabs, kept up to date from the server.
// Connects the GatewayClient (the connection) to Solid (what the UI reads).
// Create it once, in the App component.
//
// Each tab holds only the newest part of its conversation. loadOlder fetches
// the page before what it holds, over HTTP, as the user scrolls up.
import { createSignal, createStore } from 'solid-js'
import { listOlderItems } from './api.ts'
import { applyChanges, initialChatState, prependItems, type ChatItem, type ChatState } from './chat.ts'
import { GatewayClient, type ConnectionStatus } from './gateway.ts'

export interface SessionStream {
  chat: ChatState
  ready: boolean // the conversation has arrived, so the chat can be shown
  loadingOlder: boolean // an older page is being fetched
}

type Streams = Record<string, SessionStream | undefined>

// Bookkeeping for fetching older pages. Not shown, so it isn't in the store.
interface Paging {
  // Goes up with every snapshot. A fetch that started before the latest
  // snapshot is out of date when it finishes, so its result is dropped.
  generation: number
  fetching: boolean
  // Updates that arrived, while a page was being fetched, for items older
  // than what the tab holds. By position. Newer than the fetched copies.
  missed: Map<number, ChatItem>
}

export function createStreams(
  url: string,
  // Called when the server reports a problem. session is null if it isn't about one session.
  onError: (session: string | null, code: string, message: string) => void,
) {
  const [streams, setStreams] = createStore<Streams>({})
  const [status, setStatus] = createSignal<ConnectionStatus>('closed')
  const paging = new Map<string, Paging>()

  const client = new GatewayClient(url, {
    onStatus: (next) => setStatus(next),

    onSnapshot: (session, conversation) => {
      const state = paging.get(session)
      if (state) {
        state.generation += 1
        state.fetching = false
        state.missed.clear()
      }
      setStreams((all) => {
        const stream = all[session]
        if (!stream) return
        stream.chat = conversation
        stream.ready = true
        stream.loadingOlder = false
      })
    },

    onChanges: (session, changes) =>
      setStreams((all) => {
        const stream = all[session]
        if (!stream) return
        const missed = applyChanges(stream.chat, changes)
        const state = paging.get(session)
        if (state?.fetching) for (const update of missed) state.missed.set(update.index, update.item)
      }),

    onError,
  })

  // Fetches the page just before what the tab holds, and adds it at the top.
  // Resolves to true if items were added. beforeAdd runs right before they
  // are added, so the view can note where it is scrolled to.
  const loadOlder = async (session: string, beforeAdd?: () => void): Promise<boolean> => {
    const stream = streams[session]
    const state = paging.get(session)
    if (!stream?.ready || !state || state.fetching || stream.chat.start === 0) return false

    const generation = state.generation
    state.fetching = true
    setStreams((all) => {
      const s = all[session]
      if (s) s.loadingOlder = true
    })

    try {
      const page = await listOlderItems(session, stream.chat.start)
      if (state.generation !== generation || !streams[session]) return false

      beforeAdd?.()
      setStreams((all) => {
        const s = all[session]
        if (s) prependItems(s.chat, page.start, page.items, state.missed)
      })
      return page.items.length > 0
    } catch (error) {
      onError(session, 'load_older_failed', error instanceof Error ? error.message : String(error))
      return false
    } finally {
      if (state.generation === generation) {
        state.fetching = false
        state.missed.clear()
        setStreams((all) => {
          const s = all[session]
          if (s) s.loadingOlder = false
        })
      }
    }
  }

  return {
    // Each open tab's conversation, by session id. Read it like a plain object.
    streams,
    // The state of the connection, shared by all tabs.
    status,

    start: () => client.connect(),
    stop: () => client.close(),
    retryNow: () => client.retryNow(),

    loadOlder,

    // Start following a session: its conversation arrives in streams[session].
    open: (session: string) => {
      setStreams((all) => {
        if (!all[session]) all[session] = { chat: initialChatState(), ready: false, loadingOlder: false }
      })
      if (!paging.has(session)) paging.set(session, { generation: 0, fetching: false, missed: new Map() })
      client.subscribe(session)
    },

    // Stop following a session and drop its saved conversation.
    close: (session: string) => {
      client.unsubscribe(session)
      paging.delete(session)
      setStreams((all) => {
        delete all[session]
      })
    },
  }
}
