import { Trans, useLingui } from '@lingui/react/macro'
import { openUrl } from '@tauri-apps/plugin-opener'
import { useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { ipc } from '@/lib/ipc'
import type { LinearIssue } from '@/lib/ipc'
import { ExternalLinkIcon, SquareKanbanIcon } from 'lucide-react'
import { linearState } from '../utils'
import { DetailFrame } from './detail-frame'
import { IssueMarkdown } from './issue-markdown'
import { IssueStateIcon } from './issue-state-icon'
import { LabelChip } from './label-chip'

type LinearDetailProps = {
  issue: LinearIssue
  canMakeJob: boolean
  isOnBoard: boolean
  onMakeJob: (issue: LinearIssue) => void
  onClose: () => void
}

type Load = { id: string; full: LinearIssue | null; problem: string | null }

export const LinearDetail = ({ issue, canMakeJob, isOnBoard, onMakeJob, onClose }: LinearDetailProps) => {
  const { t } = useLingui()
  const [load, setLoad] = useState<Load | null>(null)

  const { id, key } = issue
  useEffect(() => {
    let isCurrent = true
    ipc
      .linearIssuesRead([id])
      .then(([full]) => {
        if (isCurrent) setLoad({ id, full: full ?? null, problem: null })
      })
      .catch((error: unknown) => {
        if (isCurrent) setLoad({ id, full: null, problem: String(error) })
      })
    return () => {
      isCurrent = false
    }
  }, [id])

  const current = load?.id === id ? load : null
  const full = current?.full ?? null
  return (
    <DetailFrame
      label={t`Issue ${key}`}
      isLoading={current === null}
      problem={full ? null : (current?.problem ?? t`Linear no longer has this issue.`)}
      onClose={onClose}
      actions={
        <>
          <Button size='sm' disabled={!full || !canMakeJob || isOnBoard} onClick={() => full && onMakeJob(full)}>
            <SquareKanbanIcon />
            {isOnBoard ? <Trans>On the board</Trans> : <Trans>Make a job</Trans>}
          </Button>
          <Button size='sm' variant='outline' onClick={() => void openUrl(issue.url)}>
            <ExternalLinkIcon />
            <Trans>Open in Linear</Trans>
          </Button>
        </>
      }
    >
      {full ? (
        <article className='flex flex-col gap-4 p-4'>
          <header className='flex flex-col gap-2'>
            <h2 className='text-base font-semibold wrap-anywhere text-foreground select-text'>
              {full.title} <span className='font-normal text-muted-foreground'>{key}</span>
            </h2>
            <div className='flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground'>
              <span className='flex items-center gap-1 rounded-sm border border-line px-2 py-0.5 text-foreground'>
                <IssueStateIcon state={linearState(full.stateType)} className='size-3.5' />
                {full.state}
              </span>
              {full.author}
            </div>
            {full.labels.length > 0 ? (
              <div className='flex flex-wrap gap-1'>
                {full.labels.map((label) => (
                  <LabelChip key={label.name} label={label} />
                ))}
              </div>
            ) : null}
          </header>
          <IssueMarkdown text={full.body} />
        </article>
      ) : null}
    </DetailFrame>
  )
}
