import { createEffect, For } from 'solid-js'
import { CloseIcon } from './icons.tsx'

export interface Tab {
  id: string
  title: string
  cwd: string // shown in the tooltip, because titles can repeat across folders
}

interface Props {
  tabs: Tab[]
  activeId: string | null
  onSelect: (id: string) => void
  onClose: (id: string) => void
}

// The open sessions, one tab each. The bar scrolls sideways when there are
// more tabs than fit, and keeps the active tab in view. Middle-click closes
// a tab, as in editors.
export default function TabBar(props: Props) {
  let barEl: HTMLDivElement | undefined

  createEffect(
    () => props.activeId,
    () => {
      // The tab for a newly active session is added on the next frame.
      requestAnimationFrame(() => {
        barEl?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
      })
    },
  )

  return (
    <div class="tab-bar" role="tablist" ref={(el) => (barEl = el)}>
      <For each={props.tabs} keyed={(tab) => tab.id}>
        {(tab) => (
          <div
            class={['tab', { active: tab().id === props.activeId }]}
            title={tab().cwd}
            onAuxClick={(e) => {
              if (e.button === 1) {
                e.preventDefault()
                props.onClose(tab().id)
              }
            }}
          >
            <button
              class="tab-select-button"
              role="tab"
              aria-selected={tab().id === props.activeId ? 'true' : 'false'}
              onClick={() => props.onSelect(tab().id)}
            >
              <span class="tab-title">{tab().title}</span>
            </button>
            <button class="tab-close-button" aria-label={`Close ${tab().title}`} onClick={() => props.onClose(tab().id)}>
              <CloseIcon />
            </button>
          </div>
        )}
      </For>
    </div>
  )
}
