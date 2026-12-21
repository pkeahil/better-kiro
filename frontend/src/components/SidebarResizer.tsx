interface Props {
  width: number
  onResize: (width: number) => void
}

const KEYBOARD_STEP = 16 // pixels per arrow key press

// The draggable bar between the sidebar and the chat. It can also be focused
// with Tab and moved with the left and right arrow keys.
export default function SidebarResizer(props: Props) {
  const startDrag = (event: PointerEvent) => {
    const handle = event.currentTarget as HTMLElement
    const startX = event.clientX
    const startWidth = props.width

    // Pointer capture keeps the drag going when the pointer moves off the
    // thin handle. preventDefault stops the drag from selecting text.
    handle.setPointerCapture(event.pointerId)
    event.preventDefault()

    const move = (moveEvent: PointerEvent) => props.onResize(startWidth + moveEvent.clientX - startX)
    const stop = () => {
      handle.removeEventListener('pointermove', move)
      handle.removeEventListener('pointerup', stop)
      handle.removeEventListener('pointercancel', stop)
    }
    handle.addEventListener('pointermove', move)
    handle.addEventListener('pointerup', stop)
    handle.addEventListener('pointercancel', stop)
  }

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'ArrowLeft') props.onResize(props.width - KEYBOARD_STEP)
    if (event.key === 'ArrowRight') props.onResize(props.width + KEYBOARD_STEP)
  }

  return (
    <div
      class="sidebar-resizer"
      role="separator"
      aria-orientation="vertical"
      aria-label="Resize sidebar"
      aria-valuenow={props.width}
      tabindex="0"
      onPointerDown={startDrag}
      onKeyDown={onKeyDown}
    />
  )
}
