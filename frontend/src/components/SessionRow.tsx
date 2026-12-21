import type { SessionInfo } from '../api.ts'
import { fullDate, timeAgo } from '../time.ts'
import { CloseIcon } from './icons.tsx'

interface Props {
  session: SessionInfo
  active: boolean
  now: number // for the "time ago" label
  onSelect: () => void
  onHide: () => void
}

// One session in a folder group: its title, and how long ago it was active.
// On hover (or keyboard focus), the time is replaced by a button that hides
// the session from the sidebar. Hiding doesn't delete it from Kiro.
export default function SessionRow(props: Props) {
  return (
    <li class={['session-list-item', { active: props.active }]} onClick={() => props.onSelect()}>
      <span class="session-list-item-name">{props.session.title ?? 'New session'}</span>
      <span class="session-list-item-time" title={fullDate(props.session.updatedAt)}>
        {timeAgo(props.session.updatedAt, props.now)}
      </span>
      <button
        class="session-list-item-hide-button"
        aria-label="Hide session"
        title="Hide from sidebar (stays in Kiro)"
        onClick={(e) => {
          e.stopPropagation() // don't also open the session
          props.onHide()
        }}
      >
        <CloseIcon />
      </button>
    </li>
  )
}
