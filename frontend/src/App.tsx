import { createSignal, onSettled, Show } from 'solid-js'
import { createSession, listSessions, openSession, type SessionInfo } from './api.ts'
import ChatView from './components/ChatView.tsx'
import NewSessionDialog from './components/NewSessionDialog.tsx'
import SessionList from './components/SessionList.tsx'
import SidebarResizer from './components/SidebarResizer.tsx'
import './App.css'

const SIDEBAR_MIN_WIDTH = 180
const SIDEBAR_MAX_WIDTH = 560
const SIDEBAR_DEFAULT_WIDTH = 260
const SIDEBAR_WIDTH_KEY = 'sidebarWidth' // localStorage key, so the width survives reloads

function savedSidebarWidth(): number {
  const saved = Number(localStorage.getItem(SIDEBAR_WIDTH_KEY))
  return saved > 0 ? saved : SIDEBAR_DEFAULT_WIDTH
}

export default function App() {
  const [sessions, setSessions] = createSignal<SessionInfo[]>([])
  const [currentId, setCurrentId] = createSignal<string | null>(null)
  const [error, setError] = createSignal<string | null>(null)
  const [sidebarWidth, setSidebarWidth] = createSignal(savedSidebarWidth())
  const [newSessionOpen, setNewSessionOpen] = createSignal(false)

  const resizeSidebar = (width: number) => {
    const clamped = Math.min(SIDEBAR_MAX_WIDTH, Math.max(SIDEBAR_MIN_WIDTH, Math.round(width)))
    setSidebarWidth(clamped)
    localStorage.setItem(SIDEBAR_WIDTH_KEY, String(clamped))
  }

  const cwdOf = (id: string) => sessions().find((session) => session.id === id)?.cwd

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
      setSessions(await listSessions())
    })
  })

  // Stored sessions are opened on the server first, which replays their history.
  const selectSession = (id: string) =>
    run(async () => {
      if (id === currentId()) return
      await openSession(id)
      setCurrentId(id)
    })

  // Called by the new-session dialog. Errors are thrown back to the dialog,
  // which shows them itself, so they aren't hidden behind its backdrop.
  const createNewSession = async (cwd: string) => {
    const session = await createSession(cwd || undefined)
    setSessions((list) => [session, ...list]) // the list is newest first
    setCurrentId(session.id)
    setNewSessionOpen(false)
  }

  return (
    <div class="app" style={{ '--sidebar-width': `${sidebarWidth()}px` }}>
      <SessionList
        sessions={sessions()}
        currentId={currentId()}
        onSelect={selectSession}
        onNewSession={() => setNewSessionOpen(true)}
      />
      <SidebarResizer width={sidebarWidth()} onResize={resizeSidebar} />

      <main class="chat">
        <Show when={error()}>
          <div class="error-banner">{error()}</div>
        </Show>

        {/* keyed: switching sessions mounts a fresh ChatView with empty state. */}
        <Show when={currentId()} keyed fallback={<p class="empty-state">Create or select a session.</p>}>
          {(id) => <ChatView sessionId={id} cwd={cwdOf(id)} run={run} />}
        </Show>
      </main>

      {/* Mounted only while open, so it starts fresh each time. */}
      <Show when={newSessionOpen()}>
        <NewSessionDialog onCreate={createNewSession} onClose={() => setNewSessionOpen(false)} />
      </Show>
    </div>
  )
}
