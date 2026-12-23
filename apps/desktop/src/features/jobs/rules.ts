import type { JobReason, JobView } from './types'

// What the owner hears about: a job that newly needs them or is ready to look at. A question or an approval is told by
// its thread already, and a job this run of the app has not seen before is not news.
export const noticeFor = (before: JobView | undefined, after: JobView | undefined): JobReason | null => {
  if (!before || !after?.reason || before === after) return null
  const { reason } = after
  if (reason.kind === 'question' || reason.kind === 'approval' || reason.kind === 'confirm') return null
  if (after.group === 'needsYou') return before.reason?.kind === reason.kind ? null : reason
  return reason.kind === 'handedIn' && before.column !== 'done' ? reason : null
}
