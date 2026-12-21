import { onSettled, type Element } from 'solid-js'

interface Props {
  title: string
  onClose: () => void
  children: Element
}

// The frame shared by the app's modal dialogs. It uses the browser's <dialog>
// element, which provides the backdrop, closes on Escape and keeps keyboard
// focus inside the dialog.
//
// The parent mounts this only while the dialog should be open, and closes it
// by unmounting it. Escape calls onClose so the parent can do that.
export default function Dialog(props: Props) {
  let dialogEl: HTMLDialogElement | undefined

  onSettled(() => {
    dialogEl?.showModal()
  })

  return (
    <dialog class="dialog" ref={(el) => (dialogEl = el)} onClose={() => props.onClose()}>
      <div class="dialog-content">
        <h2 class="dialog-title">{props.title}</h2>
        {props.children}
      </div>
    </dialog>
  )
}
