import { createMemo, Errored, For, Loading, Show } from 'solid-js'
import { getUsage } from '../api.ts'
import Dialog from './Dialog.tsx'

interface Props {
  onClose: () => void
}

const number = (value: number | undefined) =>
  value === undefined ? '?' : value.toLocaleString(undefined, { maximumFractionDigits: 2 })

// A credit bar: how much of a limit is used. The fill is capped at 100%.
function UsageBar(props: { used?: number; limit?: number }) {
  const percent = () => {
    if (!props.limit) return 0
    return Math.min(100, Math.max(0, ((props.used ?? 0) / props.limit) * 100))
  }
  return (
    <div class="usage-bar" role="img" aria-label={`${Math.round(percent())}% used`}>
      <div class="usage-bar-fill" style={{ width: `${percent()}%` }} />
    </div>
  )
}

// What /usage shows: the plan, credits used, bonus credits and when the
// billing cycle resets. Loaded each time the dialog opens.
export default function UsageDialog(props: Props) {
  const usage = createMemo(() => getUsage())

  return (
    <Dialog title="Usage" onClose={props.onClose}>
      <Errored fallback={(error) => <p class="usage-error">{String(error())}</p>}>
        <Loading fallback={<p class="usage-loading">Loading…</p>}>
          <p class="usage-plan">
            <span class="usage-plan-name">{usage().planName ?? 'Unknown plan'}</span>
            <Show when={usage().billingCycleReset}>
              {(reset) => <span class="usage-plan-reset">Resets {reset()}</span>}
            </Show>
          </p>

          <For each={usage().usageBreakdowns ?? []}>
            {(row) => (
              <div class="usage-row">
                <div class="usage-row-label">
                  <span class="usage-row-name">{row.displayName ?? 'Usage'}</span>
                  <span class="usage-row-amount">
                    {number(row.used)}
                    {row.hasLimit !== false && row.limit !== undefined ? ` / ${number(row.limit)}` : ''}
                  </span>
                </div>
                <Show when={row.hasLimit !== false && row.limit}>
                  <UsageBar used={row.used} limit={row.limit} />
                </Show>
              </div>
            )}
          </For>

          <Show when={(usage().bonusCredits ?? []).length > 0}>
            <h3 class="usage-section-title">Bonus credits</h3>
            <For each={usage().bonusCredits ?? []}>
              {(bonus) => (
                <div class="usage-row">
                  <div class="usage-row-label">
                    <span class="usage-row-name">{bonus.name ?? 'Bonus'}</span>
                    <span class="usage-row-amount">
                      {number(bonus.used)} / {number(bonus.total)}
                      <Show when={bonus.daysUntilExpiry !== undefined}>
                        <span class="usage-row-expiry"> · {bonus.daysUntilExpiry} days left</span>
                      </Show>
                    </span>
                  </div>
                  <UsageBar used={bonus.used} limit={bonus.total} />
                </div>
              )}
            </For>
          </Show>
        </Loading>
      </Errored>

      <div class="usage-actions">
        <button class="usage-close-button" type="button" onClick={() => props.onClose()}>
          Close
        </button>
      </div>
    </Dialog>
  )
}
