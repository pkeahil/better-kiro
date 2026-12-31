import { createEffect, createMemo, createSignal, flush, For, onSettled, Show } from 'solid-js'
import { cancelTurn, resolvePermission, sendPrompt, setConfigOption } from '../api.ts'
import type { SessionInfo } from '../api.ts'
import { settingsSummary } from '../configOptions.ts'
import type { AppDialog } from '../commands.ts'
import type { ConnectionStatus } from '../gateway.ts'
import type { SessionStream } from '../streams.ts'
import ChatHeader from './ChatHeader.tsx'
import ChatItem from './ChatItem.tsx'
import Composer from './Composer.tsx'
import { SpinnerIcon } from './icons.tsx'
import PermissionList from './PermissionList.tsx'
import ContextDialog from './ContextDialog.tsx'
import SessionInfoDialog from './SessionInfoDialog.tsx'
import UsageDialog from './UsageDialog.tsx'

interface Props {
  sessionId: string
  session: SessionInfo | undefined
  cwd: string | undefined
  // The session's conversation. It is kept up to date from the server's event
  // stream whether or not this view is showing, so this view only displays it.
  stream: SessionStream
  connection: ConnectionStatus
  // Runs an API call and shows its error, if any. Resolves to true on success.
  run: (action: () => Promise<void>) => Promise<boolean>
  // Removes this session from the main view. It stays open on the server.
  onClose: () => void
  // Fetches the page of items before the oldest one shown, and adds it at the
  // top. Resolves to true if items were added. beforeAdd runs right before.
  onLoadOlder: (beforeAdd: () => void) => Promise<boolean>
}

// How long loading has to take before a "Loading…" message appears. Faster
// loads show nothing, because a message that flashes by is worse than none.
const SLOW_LOAD_MS = 300

// Older items are fetched when the view is scrolled to within this distance
// of the top, so they are usually there before the user reaches it.
const LOAD_OLDER_MARGIN_PX = 600

// One open session: shows its conversation, and sends what the user does.
// App mounts a new ChatView each time the shown tab changes.
export default function ChatView(props: Props) {
  const [loadingIsSlow, setLoadingIsSlow] = createSignal(false)
  // A dialog opened by one of the app's commands, such as /usage.
  const [dialog, setDialog] = createSignal<AppDialog | null>(null)

  // The tool calls waiting for a permission answer, and the sub-agents whose
  // calls they are, so both show the "waiting" icon.
  const waiting = createMemo(() => {
    const ids = new Set<string>()
    for (const permission of props.stream.chat.permissions) {
      if (permission.toolCallId) ids.add(permission.toolCallId)
      if (permission.agentToolCallId) ids.add(permission.agentToolCallId)
    }
    return ids
  })
  let messagesEl: HTMLDivElement | undefined

  // What the newest turn that says what it cost, cost. Only the newest items
  // are on the page, which is the end of the conversation, where it is.
  const lastTurnCredits = () => {
    const items = props.stream.chat.items
    for (let i = items.length - 1; i >= 0; i--) {
      const item = items[i]
      if (item.kind === 'turn_summary' && item.credits !== null) return item.credits
    }
    return null
  }

  // Between sending a prompt and the first thing coming back (text, thinking
  // or a tool call), the user's message is the last item.
  const awaitingReply = () => {
    const items = props.stream.chat.items
    return props.stream.chat.busy && items[items.length - 1]?.kind === 'user'
  }

  // Whether the user is at the bottom of the messages. Updated on every scroll.
  // New content only scrolls the view if this is true, so reading earlier
  // messages isn't interrupted while a reply streams in.
  let atBottom = true
  const onScroll = () => {
    if (!messagesEl) return
    const distance = messagesEl.scrollHeight - messagesEl.scrollTop - messagesEl.clientHeight
    atBottom = distance < 40
    loadOlderIfNeeded()
  }

  // Fetches older items when the view is near the top, or when what is shown
  // doesn't fill the view. Adding items at the top would push what the user
  // is reading down the page, so the scroll position is moved by the height
  // that was added, and the same content stays in view.
  let loadingOlder = false
  const loadOlderIfNeeded = async () => {
    const el = messagesEl
    if (!el || loadingOlder || !props.stream.ready || props.stream.chat.start === 0) return
    if (el.scrollTop > LOAD_OLDER_MARGIN_PX && el.scrollHeight > el.clientHeight) return

    loadingOlder = true
    let heightBefore = 0
    let topBefore = 0
    try {
      const added = await props.onLoadOlder(() => {
        heightBefore = el.scrollHeight
        topBefore = el.scrollTop
      })
      if (!added) return
      flush() // put the new items on the page now, so their height can be measured
      el.scrollTop = topBefore + (el.scrollHeight - heightBefore)
    } finally {
      loadingOlder = false
    }
    loadOlderIfNeeded() // in case the view still isn't filled
  }

  // A session that hasn't finished loading its history is hidden, so the
  // messages don't appear one at a time. Show "Loading…" only if it's slow.
  onSettled(() => {
    if (props.stream.ready) return
    const timer = setTimeout(() => setLoadingIsSlow(true), SLOW_LOAD_MS)
    return () => clearTimeout(timer)
  })

  // When the history has loaded, jump to the newest message in one step.
  createEffect(
    () => props.stream.ready,
    (ready) => {
      if (ready && messagesEl) {
        atBottom = true
        messagesEl.scrollTop = messagesEl.scrollHeight
        loadOlderIfNeeded()
      }
    },
  )

  // When an item is added or the last message grows, keep the newest content
  // in view, but only if the user was already at the bottom.
  createEffect(
    () => {
      const items = props.stream.chat.items
      const last = items[items.length - 1]
      return [items.length, last && 'text' in last ? last.text.length : 0, awaitingReply()]
    },
    () => {
      if (messagesEl && atBottom) messagesEl.scrollTop = messagesEl.scrollHeight
    },
  )

  return (
    <>
      <ChatHeader
        status={props.connection}
        busy={props.stream.chat.busy}
        cwd={props.cwd}
        settings={settingsSummary(props.stream.chat.configOptions)}
        context={props.stream.chat.context}
        sessionCredits={props.stream.chat.sessionCredits}
        onShowContext={() => setDialog('context')}
        onStop={() => props.run(() => cancelTurn(props.sessionId))}
        onShowInfo={() => setDialog('session')}
        onClose={props.onClose}
      />

      <div
        class={['chat-messages', { loading: !props.stream.ready }]}
        ref={(el) => (messagesEl = el)}
        onScroll={onScroll}
      >
        {/* Present while older items exist, so its height doesn't change
            the layout when the text appears. */}
        <Show when={props.stream.chat.start > 0}>
          <p class="chat-older">{props.stream.loadingOlder ? 'Loading earlier messages…' : ''}</p>
        </Show>
        <For each={props.stream.chat.items}>{(item) => <ChatItem item={item} waiting={waiting()} />}</For>
        <Show when={awaitingReply()}>
          <p class="chat-awaiting-reply" role="status">
            <span class="chat-awaiting-reply-spinner">
              <SpinnerIcon />
            </span>
            Thinking…
          </p>
        </Show>
      </div>

      <Show when={!props.stream.ready && loadingIsSlow()}>
        <p class="chat-loading">Loading conversation…</p>
      </Show>

      <PermissionList
        requests={props.stream.chat.permissions}
        onResolve={(permissionId, optionId, reason) =>
          props.run(() => resolvePermission(permissionId, optionId, reason))
        }
      />

      <Show when={dialog() === 'context' && props.stream.chat.context}>
        {(context) => (
          <ContextDialog
            context={context()}
            sessionCredits={props.stream.chat.sessionCredits}
            lastTurnCredits={lastTurnCredits()}
            onClose={() => setDialog(null)}
          />
        )}
      </Show>

      <Show when={dialog() === 'session'}>
        <SessionInfoDialog
          sessionId={props.sessionId}
          session={props.session}
          configOptions={props.stream.chat.configOptions}
          busy={props.stream.chat.busy}
          onChange={(optionId, value) => props.run(() => setConfigOption(props.sessionId, optionId, value))}
          onClose={() => setDialog(null)}
        />
      </Show>

      <Show when={dialog() === 'usage'}>
        <UsageDialog onClose={() => setDialog(null)} />
      </Show>

      <Composer
        disabled={props.stream.chat.busy}
        commands={props.stream.chat.commands}
        commandContext={{
          openDialog: setDialog,
          configOptions: props.stream.chat.configOptions,
          busy: props.stream.chat.busy,
          setConfigOption: (optionId, value) => props.run(() => setConfigOption(props.sessionId, optionId, value)),
        }}
        onSend={(text) => props.run(() => sendPrompt(props.sessionId, text))}
      />
    </>
  )
}
