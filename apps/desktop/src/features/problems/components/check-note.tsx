import { t } from '@lingui/core/macro'
import { Trans, useLingui } from '@lingui/react/macro'
import { useNow } from '@/hooks/use-now'
import { timeAgo } from '@/lib/dates'
import type { CheckRun, CheckSkipped } from '@/lib/ipc'
import type { ProjectCheckState } from '../types'
import { relativeName } from '../utils'

const MINUTE = 60_000
const SHOWN_NAMES = 3
const REASONS = ['tooMany', 'outsideWorkspace', 'committedCompiler'] as const

const gapText = ({ gap, said }: CheckRun) => {
  switch (gap) {
    case 'noNode':
      return t`Node.js was not found.`
    case 'needsBuild':
      return t`It uses the build output of another project, which is not there yet. Build that one, then check again.`
    case 'tooMuchOutput':
      return t`It wrote too much and was stopped, so the list is not complete.`
    case 'tookTooLong':
      return t`It took more than 15 minutes and was stopped.`
    default:
      return said ?? t`It ended without a reason.`
  }
}

const skippedText = (reason: CheckSkipped['reason'], names: string) => {
  switch (reason) {
    case 'tooMany':
      return t`Only the first 60 TypeScript configs are checked. Not checked: ${names}`
    case 'outsideWorkspace':
      return t`Not checked, because the Cargo workspace does not include it: ${names}`
    case 'committedCompiler':
      return t`Not run, because it came with the repository instead of an install: ${names}`
  }
}

export const CheckNote = ({ root, check }: { root: string; check: ProjectCheckState }) => {
  const { t } = useLingui()
  const now = useNow(MINUTE)
  if (check.isRunning) return null
  if (check.error) return <p className='break-words text-destructive'>{check.error}</p>
  if (check.checkedAt === null) return null
  if (check.runs.length === 0 && check.skipped.length === 0) {
    return (
      <p>
        <Trans>There is nothing to check: no tsconfig.json with TypeScript installed, and no Cargo.toml.</Trans>
      </p>
    )
  }
  const ago = timeAgo(check.checkedAt, now)
  const unfinished = check.runs.filter((run) => run.gap !== null)
  return (
    <>
      {check.runs.length > 0 ? (
        <p>
          {check.isOld ? <Trans>Checked {ago}. Files have changed since then.</Trans> : <Trans>Checked {ago}.</Trans>}{' '}
          {check.isCut ? <Trans>The list stops at the first 50,000.</Trans> : null}
        </p>
      ) : null}
      {unfinished.map((run) => {
        const { tool } = run
        const folder = relativeName(root, run.folder)
        const reason = gapText(run)
        return (
          <p key={`${tool}\n${folder}`} title={reason} className='line-clamp-3 break-words text-warn'>
            {folder ? t`${tool} did not finish in ${folder}:` : t`${tool} did not finish:`} {reason}
          </p>
        )
      })}
      {REASONS.map((reason) => {
        const all = check.skipped.filter((one) => one.reason === reason).map((one) => relativeName(root, one.path))
        if (all.length === 0) return null
        const first = all.slice(0, SHOWN_NAMES).join(', ')
        const more = all.length - SHOWN_NAMES
        const names = more > 0 ? t`${first} and ${more} more` : first
        return (
          <p key={reason} title={all.join('\n')} className='line-clamp-3 break-words'>
            {skippedText(reason, names)}
          </p>
        )
      })}
    </>
  )
}
