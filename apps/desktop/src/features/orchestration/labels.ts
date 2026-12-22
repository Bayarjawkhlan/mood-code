import type { MessageDescriptor } from '@lingui/core'
import { msg, plural, t } from '@lingui/core/macro'
import type { ReportStatus } from '@/lib/ipc'
import type { DockGroup } from './dock'
import type { WorkerState } from './states'

export const countLabel = (group: DockGroup, count: number) => {
  switch (group) {
    case 'needsAnswer':
      return plural(count, { one: '# needs an answer', other: '# need an answer' })
    case 'working':
      return plural(count, { one: '# working', other: '# working' })
    case 'waiting':
      return plural(count, { one: '# waiting', other: '# waiting' })
    case 'blocked':
      return plural(count, { one: '# blocked', other: '# blocked' })
    case 'failed':
      return plural(count, { one: '# failed', other: '# failed' })
    case 'stopped':
      return plural(count, { one: '# stopped', other: '# stopped' })
    case 'completed':
      return plural(count, { one: '# completed', other: '# completed' })
  }
}

export const RESULT_LABELS: Record<ReportStatus, MessageDescriptor> = {
  completed: msg`Completed`,
  failed: msg`Failed`,
  blocked: msg`Blocked`
}

const withSummary = (word: string, summary: string) => (summary.trim() === '' ? word : `${word}: ${summary}`)

export const stateLabel = (state: WorkerState) => {
  switch (state.kind) {
    case 'approval': {
      const { tool } = state
      return t`${tool} needs approval`
    }
    case 'input':
      return t`Asks you a question`
    case 'asked':
      return t`Asks this thread a question`
    case 'dependencies': {
      const titles = state.titles.map((title) => `“${title}”`).join(', ')
      return t`Waits for ${titles}`
    }
    case 'slot':
      return t`Waits for a free slot`
    case 'blocked': {
      if (state.blockedBy === null) return withSummary(t`Blocked`, state.summary)
      const { title, reason } = state.blockedBy
      return reason === 'deleted'
        ? t`Never started: a sub-thread it depends on was deleted`
        : t`Never started: “${title}” did not complete`
    }
    case 'starting':
      return t`Starting…`
    case 'running':
      return t`Working`
    case 'completed':
      return withSummary(t`Completed`, state.summary)
    case 'failed':
      return withSummary(t`Failed`, state.summary)
    case 'stopped':
      return t`Stopped`
    case 'new':
      return t`Not started`
  }
}
