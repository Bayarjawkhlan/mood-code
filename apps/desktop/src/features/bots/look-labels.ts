import { plural, t } from '@lingui/core/macro'
import { formatCost } from '@/features/threads/tool-runs'
import { timeAgo } from '@/lib/dates'
import { formattingLocale } from '@/lib/i18n'
import type { Look, Suggestion } from './types'

const costText = (look: Look) => {
  if (look.costUsd !== null) return formatCost(look.costUsd)
  if (look.tokens === null) return null
  const tokens = look.tokens.toLocaleString(formattingLocale(), { notation: 'compact' })
  return t`${tokens} tokens`
}

const outcomeText = (look: Look, found: number) => {
  switch (look.status) {
    case 'running':
      return t`Looking around now`
    case 'done':
      return found === 0 ? t`found nothing new` : plural(found, { one: '# suggestion', other: '# suggestions' })
    case 'failed':
      return t`it failed`
    case 'stopped':
      if (look.why === 'usage') return t`stopped, over 85% of the usage window is used`
      return look.why === 'time' ? t`stopped after 20 minutes` : t`stopped`
    case 'skipped':
      if (look.why === 'usage') return t`skipped, over 85% of the usage window is used`
      if (look.why === 'agent') return t`skipped, only Claude Code can look around without changing anything`
      return t`skipped, nothing changed`
  }
}

export const lookOutcome = (look: Look, suggestions: ReadonlyArray<Suggestion>) => {
  const found = suggestions.filter((suggestion) => suggestion.lookId === look.id).length
  if (look.status === 'running') return outcomeText(look, found)
  return [outcomeText(look, found), costText(look)].filter((part) => part !== null).join(' · ')
}

export const lookLabel = (look: Look, suggestions: ReadonlyArray<Suggestion>, now: number) => {
  const outcome = lookOutcome(look, suggestions)
  if (look.status === 'running') return outcome
  const ago = timeAgo(look.at, now)
  return `${t`Last looked ${ago}`} · ${outcome}`
}
