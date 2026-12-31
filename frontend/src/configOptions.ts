// Reading a session's settings (see ConfigOption in chat.ts).
import type { ConfigChoice, ConfigOption } from './chat.ts'

export const optionOf = (options: ConfigOption[], id: string): ConfigOption | undefined =>
  options.find((option) => option.id === id)

export const currentChoice = (option: ConfigOption | undefined): ConfigChoice | undefined =>
  option?.options.find((choice) => choice.value === option.currentValue)

// "1.3×": what a model costs in credits, relative to the others.
export const rateLabel = (rate: number): string => `${rate}×`

// "claude-sonnet-5.6 · Default · High": the model, the agent and, if the model
// has one, the effort level. Left out where Kiro hasn't said.
export function settingsSummary(options: ConfigOption[]): string {
  return ['model', 'mode', 'effortLevel']
    .map((id) => currentChoice(optionOf(options, id))?.name)
    .filter((name): name is string => !!name)
    .join(' · ')
}
