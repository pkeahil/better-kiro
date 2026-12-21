import { createSignal, Match, onSettled, Show, Switch } from 'solid-js'
import {
  createSession,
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

// Which dialog is open, if any. folder is set when it was opened from a
// folder in the sidebar, and unset for the global buttons.
type OpenDialog = { kind: 'new'; folder?: string } | { kind: 'open'; folder?: string } | null

export default function App() {
  const [sessions, setSessions] = createSignal<SessionInfo[]>([])
  const [workspace, setWorkspace] = createSignal<Workspace>({ folders: [], hiddenSessions: [] })
  const [currentId, setCurrentId] = createSignal<string | null>(null)
  const [error, setError] = createSignal<string | null>(null)
  const [dialog, setDialog] = createSignal<OpenDialog>(null)
  const [sidebarWidth, setSidebarWidth] = createSignal(savedSidebarWidth())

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
      const [allSessions, view] = await Promise.all([listSessions(), getWorkspace()])
      setSessions(allSessions)
      setWorkspace(view)
    })
  })

  // Opens a stored session: the server replays its history, and also puts it
  // and its folder back in the sidebar, so the workspace is reloaded after.
  // Throws on failure; callers decide where to show the error.
  const openStoredSession = async (id: string) => {
    if (id !== currentId()) {
      await openSession(id)
      setCurrentId(id)
    }
    setWorkspace(await getWorkspace())
  }

  // Creating a session also adds its folder to the sidebar (on the server).
  const createNewSession = async (cwd: string) => {
    const session = await createSession(cwd || undefined)
    setSessions((list) => [session, ...list])
    setCurrentId(session.id)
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
      <SessionList
        sessions={sessions()}
        workspace={workspace()}
        currentId={currentId()}
        onSelect={(id) => run(() => openStoredSession(id))}
        onHideSession={(id) =>
          run(async () => {
            setWorkspace(await hideSession(id))
          })
        }
        onNewSession={(folder) => setDialog({ kind: 'new', folder })}
        onOpenSession={showOpenDialog}
        onRemoveFolder={(folder) =>
          run(async () => {
            setWorkspace(await removeFolder(folder))
          })
        }
      />
      <SidebarResizer width={sidebarWidth()} onResize={resizeSidebar} />

      <main class="chat">
        <Show when={error()}>
          <div class="error-banner">{error()}</div>
        </Show>

        {/* keyed: switching sessions mounts a fresh ChatView with empty state. */}
        <Show when={currentId()} keyed fallback={<p class="empty-state">Create or select a session.</p>}>
          {(id) => <ChatView sessionId={id} cwd={cwdOf(id)} run={run} onClose={() => setCurrentId(null)} />}
        </Show>
      </main>

      {/* Dialogs are mounted only while open, so each one starts fresh. */}
      <Switch>
        <Match when={dialog()?.kind === 'new' && dialog()}>
          {(open) => (
            <NewSessionDialog folder={open().folder} onCreate={createNewSession} onClose={() => setDialog(null)} />
          )}
        </Match>
        <Match when={dialog()?.kind === 'open' && dialog()}>
          {(open) => (
            <OpenSessionDialog
              folder={open().folder}
              sessions={sessions()}
              hiddenSessions={workspace().hiddenSessions}
              onOpen={async (id) => {
                await openStoredSession(id)
                setDialog(null)
              }}
              onClose={() => setDialog(null)}
            />
          )}
        </Match>
      </Switch>
    </div>
  )
}
