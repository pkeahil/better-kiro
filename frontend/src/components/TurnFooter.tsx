import { Show } from 'solid-js'
import { formatCredits } from '../contextUsage.ts'
import { formatSeconds } from '../time.ts'

interface Props {
  credits: number | null
  elapsedMs: number | null
}

// The line that ends a turn: what it cost, and how long it took.
export default function TurnFooter(props: Props) {
  const parts = () => [
    ...(props.credits !== null ? [`${formatCredits(props.credits)} credits`] : []),
    ...(props.elapsedMs !== null ? [formatSeconds(props.elapsedMs / 1000)] : []),
  ]

  return (
    <Show when={parts().length > 0}>
      <p class="turn-footer">{parts().join(' · ')}</p>
    </Show>
  )
}
