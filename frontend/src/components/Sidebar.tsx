import SessionList, { type SessionListProps } from './SessionList.tsx'

interface Props extends SessionListProps {
  onShowUsage: () => void
}

// The sidebar: the app's name and buttons to start or open a session at the
// top, the sessions by folder, and at the bottom, things about the account
// rather than a session. Only the sessions scroll; the top and bottom stay in
// place.
export default function Sidebar(props: Props) {
  return (
    <aside class="sidebar">
      <h1 class="sidebar-title">Better Kiro</h1>
      <div class="sidebar-actions">
        <button class="new-session-button" onClick={() => props.onNewSession()}>
          New session
        </button>
        <button class="open-session-button" onClick={() => props.onOpenSession()}>
          Open…
        </button>
      </div>

      <SessionList
        sessions={props.sessions}
        workspace={props.workspace}
        currentId={props.currentId}
        onSelect={props.onSelect}
        onHideSession={props.onHideSession}
        onNewSession={props.onNewSession}
        onOpenSession={props.onOpenSession}
        onRemoveFolder={props.onRemoveFolder}
      />

      <footer class="sidebar-footer">
        <button class="usage-button" onClick={() => props.onShowUsage()}>
          Usage
        </button>
      </footer>
    </aside>
  )
}
