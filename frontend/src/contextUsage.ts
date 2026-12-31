// Showing a session's context usage and credits (see ContextUsage in chat.ts).
import type { ContextCategory, ContextUsage } from './chat.ts'

// How full the window is: green below half, yellow up to where Kiro summarizes
// the conversation (80), red from there.
export type ContextLevel = 'ok' | 'warn' | 'high'

export function contextLevel(percentage: number): ContextLevel {
  if (percentage >= 80) return 'high'
  if (percentage >= 50) return 'warn'
  return 'ok'
}

// "0.8%", "5.5%", "42%". Less than a tenth of a percent is "<0.1%".
export function formatPercent(percent: number): string {
  if (percent <= 0) return '0%'
  if (percent < 0.1) return '<0.1%'
  if (percent >= 10) return `${Math.round(percent)}%`
  return `${Number(percent.toFixed(1))}%`
}

// "0.03", "1.20". Less than a hundredth is "<0.01". The unit is left to the caller.
export function formatCredits(credits: number): string {
  return credits < 0.01 ? '<0.01' : credits.toFixed(2)
}

// What fills the window, in the order they are listed, with their names.
export const CONTEXT_CATEGORIES: { key: ContextCategory; label: string }[] = [
  { key: 'contextFiles', label: 'Agent files' },
  { key: 'tools', label: 'Tools' },
  { key: 'memory', label: 'Memory' },
  { key: 'kiroResponses', label: 'Kiro responses' },
  { key: 'yourPrompts', label: 'Your prompts' },
  { key: 'sessionFiles', label: 'Session files' },
]

// The parts that hold something, in order.
export function contextParts(context: ContextUsage) {
  const breakdown = context.breakdown ?? {}
  return CONTEXT_CATEGORIES.flatMap(({ key, label }) => {
    const part = breakdown[key]
    return part && part.tokens > 0 ? [{ key, label, part }] : []
  })
}

export const formatTokens = (tokens: number): string => `${tokens.toLocaleString()} tokens`
