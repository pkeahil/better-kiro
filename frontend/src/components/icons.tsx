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

// A circle with an "i": "about this".
export const InfoIcon = () => (
  <svg
    width="14"
    height="14"
    viewBox="0 0 14 14"
    fill="none"
    stroke="currentColor"
    stroke-width="1.5"
    stroke-linecap="round"
    aria-hidden="true"
  >
    <circle cx="7" cy="7" r="5.25" />
    <path d="M7 6.25v3.25M7 4.4v.1" />
  </svg>
)

export const CloseIcon = () => <Icon path="M3.5 3.5l7 7M10.5 3.5l-7 7" />

export const ChevronIcon = () => <Icon path="M5 3l4 4-4 4" />

// A three-quarter ring. The CSS spins it (see .tab-status.working).
export const SpinnerIcon = () => (
  <svg width="12" height="12" viewBox="0 0 12 12" fill="none" aria-hidden="true">
    <circle cx="6" cy="6" r="4.5" stroke="currentColor" stroke-width="1.6" opacity="0.25" />
    <path d="M6 1.5a4.5 4.5 0 0 1 4.5 4.5" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" />
  </svg>
)

// A filled circle with "!": something needs the user's attention.
export const AttentionIcon = () => (
  <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
    <circle cx="6" cy="6" r="6" fill="currentColor" />
    <path d="M6 3v3.4" stroke="var(--color-attention-mark)" stroke-width="1.6" stroke-linecap="round" />
    <circle cx="6" cy="8.7" r="0.9" fill="var(--color-attention-mark)" />
  </svg>
)
