import { createEffect, createSignal, createStore, For, Show } from 'solid-js'
import { cancelTurn, openEvents, resolvePermission, sendPrompt } from '../api.ts'
import { applyEvent, initialChatState, type ChatState } from '../chat.ts'
import ChatHeader from './ChatHeader.tsx'
import ChatItem from './ChatItem.tsx'
import Composer from './Composer.tsx'
import PermissionPrompt from './PermissionPrompt.tsx'

interface Props {
  sessionId: string
  cwd: string | undefined
  // Runs an API call and shows its error, if any. Resolves to true on success.
  run: (action: () => Promise<void>) => Promise<boolean>
  // Removes this session from the main view. It stays open on the server.
  onClose: () => void
}

// One open session: connects to its event stream and shows the conversation.
// App mounts a new ChatView for each session, so the state here starts fresh.
export default function ChatView(props: Props) {
  const [chat, setChat] = createStore<ChatState>(initialChatState())
  const [connected, setConnected] = createSignal(false)
  let messagesEl: HTMLDivElement | undefined

  // Whether the user is at the bottom of the messages. Updated on every scroll.
  // New content only scrolls the view if this is true, so reading earlier
  // messages isn't interrupted while a reply streams in.
  let atBottom = true
  const onScroll = () => {
    if (!messagesEl) return
    const distance = messagesEl.scrollHeight - messagesEl.scrollTop - messagesEl.clientHeight
    atBottom = distance < 40
  }

  // Open the event stream. The returned function closes it when this view goes away.
  createEffect(
    () => props.sessionId,
    (id) =>
      openEvents(id, {
        onEvent: (event) =>
          setChat((draft) => {
            applyEvent(draft, event)
          }),
        onConnectionChange: setConnected,
      }),
  )

  // When an item is added or the last message grows, keep the newest content
  // in view, but only if the user was already at the bottom.
  createEffect(
    () => {
      const last = chat.items[chat.items.length - 1]
      return [chat.items.length, last && 'text' in last ? last.text.length : 0]
    },
    () => {
      if (messagesEl && atBottom) messagesEl.scrollTop = messagesEl.scrollHeight
    },
  )

  return (
    <>
      <ChatHeader
        connected={connected()}
        busy={chat.busy}
        cwd={props.cwd}
        onStop={() => props.run(() => cancelTurn(props.sessionId))}
        onClose={props.onClose}
      />

      <div class="chat-messages" ref={(el) => (messagesEl = el)} onScroll={onScroll}>
        <For each={chat.items}>{(item) => <ChatItem item={item} />}</For>
      </div>

      {/* keyed: each request gets a fresh prompt, so a half-written reason
          doesn't carry over to the next request. */}
      <Show when={chat.permissions[0]} keyed>
        {(request) => (
          <PermissionPrompt
            request={request}
            onResolve={(optionId, reason) =>
              props.run(() => resolvePermission(request.permissionId, optionId, reason))
            }
          />
        )}
      </Show>

      <Composer disabled={chat.busy} onSend={(text) => props.run(() => sendPrompt(props.sessionId, text))} />
    </>
  )
}
