import { plural, t } from '@lingui/core/macro'
import { Trans, useLingui } from '@lingui/react/macro'
import { Button } from '@/components/ui/button'
import { IconTooltip } from '@/features/shortcuts/components/icon-button'
import { useTranslate } from '@/lib/i18n'
import type { LeftFile, Refusal } from '@/lib/ipc'
import { XIcon } from 'lucide-react'
import { REFUSAL_LABELS } from '../constants'
import { useSearch } from '../store'
import type { ChangedReport, ShownReport } from '../types'
import { retryPicks, retryRest, undoReplacements } from '../utils'
import { FileNames } from './file-names'

const byReason = (left: ReadonlyArray<LeftFile>) => {
  const groups = new Map<string, { reason: Refusal; paths: Array<string> }>()
  for (const { path, reason } of left) {
    const key = reason.type === 'failed' ? reason.message : reason.type
    const group = groups.get(key) ?? { reason, paths: [] }
    group.paths.push(path)
    groups.set(key, group)
  }
  return [...groups.values()]
}

const LeftFiles = ({ left }: { left: ReadonlyArray<LeftFile> }) => {
  const translate = useTranslate()
  return (
    <ul className='mt-1 flex max-h-40 flex-col gap-0.5 overflow-y-auto text-[12px] text-muted-foreground'>
      {byReason(left).map(({ reason, paths }) => (
        <li key={reason.type === 'failed' ? reason.message : reason.type}>
          <span className='text-fg2'>
            {translate(REFUSAL_LABELS[reason.type])}
            {reason.type === 'failed' ? ` (${reason.message})` : ''}:
          </span>{' '}
          <FileNames paths={paths} />
        </li>
      ))}
    </ul>
  )
}

const changedText = ({ label, files }: ChangedReport, count: string) => {
  const { kind, from, to } = label
  if (files === 0) return t`Nothing was changed.`
  return kind === 'rename' ? t`Renamed ${from} to ${to} in ${count}.` : t`${from}: ${count} changed.`
}

export const ReportCard = ({ root, shown }: { root: string; shown: ShownReport }) => {
  const { t } = useLingui()
  const canRetry = useSearch((state) => retryPicks(root, state).length > 0)
  const setReport = useSearch((state) => state.setReport)

  const { left } = shown.report
  const fileCount = plural(shown.files, { one: '# file', other: '# files' })
  const leftCount = plural(left.length, { one: '# file was left as it is', other: '# files were left as they are' })
  const matches = shown.kind === 'undone' ? '' : plural(shown.matches, { one: '# match', other: '# matches' })
  const undoIds = shown.kind === 'undone' ? [] : shown.undoIds
  return (
    <section role='status' className='mx-2 mb-1.5 rounded border border-line bg-panel px-2 py-1.5 text-[12px]'>
      <div className='flex items-start gap-1'>
        <p className='min-w-0 flex-1'>
          {shown.kind === 'undone'
            ? t`Undone in ${fileCount}.`
            : shown.kind === 'changed'
              ? changedText(shown, fileCount)
              : shown.files === 0
                ? t`Nothing was replaced.`
                : t`Replaced ${matches} in ${fileCount}.`}
          {left.length > 0 ? ` ${leftCount}.` : ''}
        </p>
        <IconTooltip label={t`Dismiss`}>
          <button
            type='button'
            aria-label={t`Dismiss`}
            onClick={() => setReport(null)}
            className='icon-action focus-ring'
          >
            <XIcon />
          </button>
        </IconTooltip>
      </div>
      {left.length > 0 ? <LeftFiles left={left} /> : null}
      {undoIds.length > 0 || canRetry ? (
        <div className='mt-1.5 flex flex-wrap gap-1.5'>
          {undoIds.length > 0 ? (
            <Button size='xs' variant='outline' onClick={() => void undoReplacements(root, undoIds)}>
              <Trans>Undo all</Trans>
            </Button>
          ) : null}
          {canRetry ? (
            <Button size='xs' variant='outline' onClick={() => void retryRest(root)}>
              <Trans>Try the rest again</Trans>
            </Button>
          ) : null}
        </div>
      ) : null}
    </section>
  )
}
