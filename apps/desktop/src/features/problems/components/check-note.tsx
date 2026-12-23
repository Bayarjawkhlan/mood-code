import { Trans, useLingui } from '@lingui/react/macro'
import { useNow } from '@/hooks/use-now'
import { timeAgo } from '@/lib/dates'
import type { ProjectCheckState } from '../types'
import { relativeName } from '../utils'

const MINUTE = 60_000

export const CheckNote = ({ root, check }: { root: string; check: ProjectCheckState }) => {
  const { t } = useLingui()
  const now = useNow(MINUTE)
  if (check.isRunning) return null
  if (check.error) return <p className='break-words text-destructive'>{check.error}</p>
  if (check.checkedAt === null) return null
  if (check.runs.length === 0) {
    return (
      <p>
        <Trans>There is nothing to check: no tsconfig.json with TypeScript installed, and no Cargo.toml.</Trans>
      </p>
    )
  }
  const ago = timeAgo(check.checkedAt, now)
  const failed = check.runs.filter((run) => run.failure !== null)
  return (
    <>
      <p>
        {check.isOld ? <Trans>Checked {ago}. Files have changed since then.</Trans> : <Trans>Checked {ago}.</Trans>}{' '}
        {check.isCut ? <Trans>The list stops at the first 50,000.</Trans> : null}
      </p>
      {failed.map((run) => {
        const { tool } = run
        const folder = relativeName(root, run.folder)
        return (
          <p key={`${tool}\n${folder}`} title={run.failure ?? undefined} className='line-clamp-2 break-words text-warn'>
            {folder ? t`${tool} did not run in ${folder}:` : t`${tool} did not run:`} {run.failure}
          </p>
        )
      })}
    </>
  )
}
