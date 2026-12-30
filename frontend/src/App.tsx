import { createMemo, createSignal, Match, onSettled, Show, Switch } from 'solid-js'
import {
  createSession,
  gatewayUrl,
  getWorkspace,
  hideSession,
  listSessions,
  openSession,
  removeFolder,
  type SessionInfo,
  type Workspace,
} from './api.ts'
import ChatView from './components/ChatView.tsx'
import NewSessionDialog from './components/NewSessionDialog.tsx'
import OpenSessionDialog from './components/OpenSessionDialog.tsx'
import Sidebar from './components/Sidebar.tsx'
import SidebarResizer from './components/SidebarResizer.tsx'
import TabBar, { type TabStatus } from './components/TabBar.tsx'
import UsageDialog from './components/UsageDialog.tsx'
import { createStreams } from './streams.ts'
import './App.css'

const SIDEBAR_MIN_WIDTH = 180
const SIDEBAR_MAX_WIDTH = 560
const SIDEBAR_DEFAULT_WIDTH = 260
const SIDEBAR_WIDTH_KEY = 'sidebarWidth' // localStorage key, so the width survives reloads

function savedSidebarWidth(): number {
  const saved = Number(localStorage.getItem(SIDEBAR_WIDTH_KEY))
  return saved > 0 ? saved : SIDEBAR_DEFAULT_WIDTH
}

// The open tabs are remembered in this browser, so a reload brings them back.
const OPEN_TABS_KEY = 'openTabs'
const ACTIVE_TAB_KEY = 'activeTab'

function savedTabs(): { tabs: string[]; active: string | null } {
  try {
    const tabs = JSON.parse(localStorage.getItem(OPEN_TABS_KEY) ?? '[]')
    const active = localStorage.getItem(ACTIVE_TAB_KEY)
    return { tabs: Array.isArray(tabs) ? tabs.filter((id) => typeof id === 'string') : [], active }
  } catch {
    return { tabs: [], active: null }
  }
}

// Which dialog is open, if any. folder is set when it was opened from a
// folder in the sidebar, and unset for the global buttons.
type OpenDialog =
  | { kind: 'new'; folder?: string }
  | { kind: 'open'; folder?: string }
  | { kind: 'usage' }
  | null

export default function App() {
  const [sessions, setSessions] = createSignal<SessionInfo[]>([])
  const [workspace, setWorkspace] = createSignal<Workspace>({ folders: [], hiddenSessions: [] })
  // The open sessions, in tab order, and which one is shown. Only the shown
  // one is connected to the server's event stream, because a browser allows
  // just a few connections to one server.
  const [openTabs, setOpenTabs] = createSignal<string[]>([])
  const [activeId, setActiveId] = createSignal<string | null>(null)
  const [error, setError] = createSignal<string | null>(null)
  const [dialog, setDialog] = createSignal<OpenDialog>(null)
  // The open dialog, if it is of that kind, typed as that kind.
  const newDialog = () => {
    const open = dialog()
    return open?.kind === 'new' ? open : undefined
  }
  const openDialog = () => {
    const open = dialog()
    return open?.kind === 'open' ? open : undefined
  }
  const [sidebarWidth, setSidebarWidth] = createSignal(savedSidebarWidth())

  const resizeSidebar = (width: number) => {
    const clamped = Math.min(SIDEBAR_MAX_WIDTH, Math.max(SIDEBAR_MIN_WIDTH, Math.round(width)))
    setSidebarWidth(clamped)
    localStorage.setItem(SIDEBAR_WIDTH_KEY, String(clamped))
  }

  // One connection to the server carries the events of every open tab, so
  // each tab's conversation stays up to date while it is in the background.
  // Opening a tab subscribes to its session, and closing it unsubscribes.
  const streams = createStreams(gatewayUrl(), (session, code, message) => {
    setError(message)
    // Kiro no longer has this session, or couldn't load it, so its tab can't work.
    if (session && (code === 'session_not_found' || code === 'open_failed')) closeTab(session)
  })

  onSettled(() => {
    streams.start()
    // When the browser reports it is back online, don't wait out the retry delay.
    const retry = () => streams.retryNow()
    window.addEventListener('online', retry)
    return () => {
      window.removeEventListener('online', retry)
      streams.stop()
    }
  })

  const cwdOf = (id: string) => sessions().find((session) => session.id === id)?.cwd

  // Each tab's status comes from its conversation, which stays up to date
  // in the background, so a tab that needs an answer shows it while hidden.
  const tabs = createMemo(() =>
    openTabs().map((id) => {
      const session = sessions().find((s) => s.id === id)
      const chat = streams.streams[id]?.chat
      const status: TabStatus = chat?.permissions.length ? 'waiting' : chat?.busy ? 'working' : 'idle'
      return { id, title: session?.title ?? 'New session', cwd: session?.cwd ?? '', status }
    }),
  )

  // Sets the open tabs and the shown one together, and saves them. Takes the
  // new values directly, because a signal still returns its old value right
  // after it is set.
  const showTabs = (tabIds: string[], active: string | null) => {
    setOpenTabs(tabIds)
    setActiveId(active)
    localStorage.setItem(OPEN_TABS_KEY, JSON.stringify(tabIds))
    localStorage.setItem(ACTIVE_TAB_KEY, active ?? '')
  }

  // Runs an API call. If it throws, the message is shown in the error banner.
  // Starting a new call clears the previous error. Resolves to true on success.
  const run = async (action: () => Promise<void>): Promise<boolean> => {
    setError(null)
    try {
      await action()
      return true
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
      return false
    }
  }

  onSettled(() => {
    run(async () => {
      const [allSessions, view] = await Promise.all([listSessions(), getWorkspace()])
      setSessions(allSessions)
      setWorkspace(view)

      // Bring back the tabs from the last visit, except sessions Kiro no
      // longer has. Subscribing makes the server load each session if it
      // isn't loaded, which also replays its history.
      const saved = savedTabs()
      const known = new Set(allSessions.map((session) => session.id))
      const restored = saved.tabs.filter((id) => known.has(id))
      const active = saved.active && restored.includes(saved.active) ? saved.active : null

      restored.forEach(streams.open)
      showTabs(restored, active)
    })
  })

  // Shows a session's tab. A tab that is already open just comes to the
  // front, because its conversation is already up to date. Otherwise the
  // session is opened on the server, which also puts it and its folder back in
  // the sidebar, and a tab is added.
  // Throws on failure; callers decide where to show the error.
  const activateTab = async (id: string) => {
    if (openTabs().includes(id)) {
      showTabs(openTabs(), id)
      return
    }

    await openSession(id)
    streams.open(id)
    showTabs([...openTabs(), id], id)
    setWorkspace(await getWorkspace())
  }

  // Closes a tab. The session stays in the sidebar and in Kiro, and a turn in
  // progress keeps running on the server. If the shown tab is closed, the tab
  // that took its place (the one to its right, else to its left) is shown.
  const closeTab = (id: string) => {
    const before = openTabs()
    const index = before.indexOf(id)
    if (index < 0) return

    const remaining = before.filter((tabId) => tabId !== id)
    const next = id === activeId() ? (remaining[index] ?? remaining[index - 1] ?? null) : activeId()

    streams.close(id)
    showTabs(remaining, next)
  }

  // Creating a session also adds its folder to the sidebar (on the server).
  const createNewSession = async (cwd: string) => {
    const session = await createSession(cwd || undefined)
    setSessions((list) => [session, ...list])
    streams.open(session.id)
    showTabs([...openTabs(), session.id], session.id)
    setWorkspace(await getWorkspace())
    setDialog(null)
  }

  const showOpenDialog = (folder?: string) =>
    run(async () => {
      setSessions(await listSessions()) // so the list includes sessions made elsewhere
      setDialog({ kind: 'open', folder })
    })

  return (
    <div class="app" style={{ '--sidebar-width': `${sidebarWidth()}px` }}>
      <Sidebar
        sessions={sessions()}
        workspace={workspace()}
        currentId={activeId()}
        onSelect={(id) => run(() => activateTab(id))}
        onHideSession={(id) =>
          run(async () => {
            setWorkspace(await hideSession(id))
            closeTab(id) // a hidden session is out of view, so its tab closes too
          })
        }
        onNewSession={(folder) => setDialog({ kind: 'new', folder })}
        onOpenSession={showOpenDialog}
        onShowUsage={() => setDialog({ kind: 'usage' })}
        onRemoveFolder={(folder) =>
          run(async () => {
            setWorkspace(await removeFolder(folder))
          })
        }
      />
      <SidebarResizer width={sidebarWidth()} onResize={resizeSidebar} />

      <main class="chat">
        <Show when={tabs().length > 0}>
          <TabBar
            tabs={tabs()}
            activeId={activeId()}
            onSelect={(id) => run(() => activateTab(id))}
            onClose={closeTab}
          />
        </Show>

        <Show when={error()}>
          <div class="error-banner">{error()}</div>
        </Show>

        {/* keyed: switching tabs mounts a fresh ChatView, so its scroll position starts at the bottom. */}
        <Show when={activeId()} keyed fallback={<p class="empty-state">Create or select a session.</p>}>
          {(id) => (
            <Show when={streams.streams[id]}>
              {(stream) => (
                <ChatView
                  sessionId={id}
                  session={sessions().find((session) => session.id === id)}
                  cwd={cwdOf(id)}
                  stream={stream()}
                  connection={streams.status()}
                  run={run}
                  onClose={() => closeTab(id)}
                  onLoadOlder={(beforeAdd) => streams.loadOlder(id, beforeAdd)}
                />
              )}
            </Show>
          )}
        </Show>
      </main>

      {/* Dialogs are mounted only while open, so each one starts fresh. */}
      <Switch>
        <Match when={newDialog()}>
          {(open) => (
            <NewSessionDialog folder={open().folder} onCreate={createNewSession} onClose={() => setDialog(null)} />
          )}
        </Match>
        <Match when={openDialog()}>
          {(open) => (
            <OpenSessionDialog
              folder={open().folder}
              sessions={sessions()}
              hiddenSessions={workspace().hiddenSessions}
              onOpen={async (id) => {
                await activateTab(id)
                setDialog(null)
              }}
              onClose={() => setDialog(null)}
            />
          )}
        </Match>
        <Match when={dialog()?.kind === 'usage'}>
          <UsageDialog onClose={() => setDialog(null)} />
        </Match>
      </Switch>
    </div>
  )
}
