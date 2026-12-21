// Small line icons for buttons. They use the text color (currentColor), so a
// button's CSS color styles its icon too. Each button that uses one must have
// an aria-label, because the icon has no text.

const Icon = (props: { path: string }) => (
  <svg
    width="14"
    height="14"
    viewBox="0 0 14 14"
    fill="none"
    stroke="currentColor"
    stroke-width="1.5"
    stroke-linecap="round"
    stroke-linejoin="round"
    aria-hidden="true"
  >
    <path d={props.path} />
  </svg>
)

export const PlusIcon = () => <Icon path="M7 2.5v9M2.5 7h9" />

// Three lines: "open from a list".
export const ListIcon = () => <Icon path="M2.5 3.5h9M2.5 7h9M2.5 10.5h9" />

export const CloseIcon = () => <Icon path="M3.5 3.5l7 7M10.5 3.5l-7 7" />

export const ChevronIcon = () => <Icon path="M5 3l4 4-4 4" />
