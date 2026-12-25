import { Plural, Trans, useLingui } from '@lingui/react/macro'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Spinner } from '@/components/ui/spinner'
import { useGit } from '@/features/git/store'
import type { ActiveLocation } from '@/features/workspace/types'
import type { GitUnfinished } from '@/lib/ipc'
import { BotIcon, CheckIcon, EllipsisIcon, GitMergeIcon, XIcon } from 'lucide-react'
import { countLeft, markAllSolved, solveWithAgent, useConflicts } from '../solving'
import { useGitEditor } from '../store'
import { continueUnfinished, useUnfinished } from '../unfinished'
import { CancelLabel, CancelMergeDialog } from './cancel-merge-dialog'

export const UnfinishedBar = ({ location }: { location: ActiveLocation }) => {
  const unfinished = useUnfinished(location.root)

  return unfinished === null ? null : <Bar location={location} unfinished={unfinished} />
}

type BarProps = { location: ActiveLocation; unfinished: GitUnfinished }

const Bar = ({ location, unfinished }: BarProps) => {
  const { t } = useLingui()
  const { root } = location
  const { files } = useConflicts(root)
  const onScreen = useGitEditor((state) => state.onScreen)
  const busy = useGit((state) => state.busy)

  const [isAsking, setIsAsking] = useState(false)

  const { kind, open, openHere } = unfinished
  const left = countLeft(root, files, onScreen)
  return (
    <section
      aria-label={t`Unfinished merge`}
      className='flex shrink-0 flex-col gap-2 border-y border-warn/50 bg-warn/8 px-3 py-2.5'
    >
      <div className='flex items-start gap-2'>
        <GitMergeIcon className='mt-0.5 size-3.5 shrink-0 text-warn' />
        <div className='flex min-w-0 flex-1 flex-col text-xs leading-5'>
          <Title unfinished={unfinished} />
          <p role='status' className='text-muted-foreground'>
            {open === 0 ? (
              <Trans>No conflicts left. Continue to finish it.</Trans>
            ) : openHere === 0 ? (
              <Plural
                value={open}
                one='# file outside this folder has conflicts.'
                other='# files outside this folder have conflicts.'
              />
            ) : files.length === 0 ? null : left.conflicts === 0 ? (
              <Trans>No conflict lines left. Check the files, then mark them as solved.</Trans>
            ) : (
              <Trans>
                <Plural value={left.conflicts} one='# conflict' other='# conflicts' /> left in{' '}
                <Plural value={left.files} one='# file' other='# files' />.
              </Trans>
            )}
          </p>
        </div>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button
              type='button'
              aria-label={t`More merge actions`}
              title={t`More merge actions`}
              disabled={busy !== null}
              className='icon-action size-6! focus-ring disabled:opacity-50'
            >
              <EllipsisIcon />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align='end' className='min-w-44'>
            <DropdownMenuItem variant='destructive' onSelect={() => setIsAsking(true)}>
              <XIcon />
              <CancelLabel kind={kind} />…
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      {open === 0 ? (
        <Button size='sm' disabled={busy !== null} onClick={() => void continueUnfinished(root, kind)}>
          {busy?.action === 'continue' ? <Spinner /> : <CheckIcon />}
          <Trans>Continue</Trans>
        </Button>
      ) : files.length > 0 && left.conflicts === 0 ? (
        <Button size='sm' disabled={busy !== null} onClick={() => void markAllSolved(root)}>
          <CheckIcon />
          <Trans>Mark all as solved</Trans>
        </Button>
      ) : files.length > 0 ? (
        <Button size='sm' disabled={busy !== null} onClick={() => void solveWithAgent(location)}>
          <BotIcon />
          <Trans>Resolve with an agent</Trans>
        </Button>
      ) : null}
      {isAsking ? <CancelMergeDialog root={root} unfinished={unfinished} onClose={() => setIsAsking(false)} /> : null}
    </section>
  )
}

const Title = ({ unfinished: { kind, sides } }: { unfinished: GitUnfinished }) => {
  const { ours, theirs } = sides
  const hasBoth = ours !== null && theirs !== null
  return (
    <>
      <h3 className='font-medium text-warn'>
        {kind === 'merge' ? (
          <Trans>Merging</Trans>
        ) : kind === 'rebase' ? (
          <Trans>Rebasing</Trans>
        ) : kind === 'cherryPick' ? (
          <Trans>Cherry-picking</Trans>
        ) : (
          <Trans>Reverting</Trans>
        )}
      </h3>
      {hasBoth ? (
        <p className='wrap-anywhere'>
          {kind === 'rebase' ? (
            <Trans>
              {theirs} onto {ours}
            </Trans>
          ) : kind === 'revert' ? (
            <Trans>
              {theirs} in {ours}
            </Trans>
          ) : (
            <Trans>
              {theirs} into {ours}
            </Trans>
          )}
        </p>
      ) : null}
    </>
  )
}
