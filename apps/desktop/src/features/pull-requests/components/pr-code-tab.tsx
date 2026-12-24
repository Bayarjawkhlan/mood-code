import { Trans, useLingui } from '@lingui/react/macro'
import { useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { ScrollArea } from '@/components/ui/scroll-area'
import { Skeleton } from '@/components/ui/skeleton'
import { DiffFold } from '@/features/editor/components/diff-fold'
import { useEditor } from '@/features/editor/store'
import { joinPath } from '@/features/files/paths'
import { formatCount } from '@/features/git/utils'
import { ReviewBar } from '@/features/review-notes/components/review-bar'
import { reviewKey } from '@/features/review-notes/store'
import type { ReviewTarget } from '@/features/review-notes/types'
import { showPage } from '@/features/shell/utils'
import { ipc } from '@/lib/ipc'
import type { PrDetail, PrFileStatus, PrFiles } from '@/lib/ipc'
import { cn } from '@/lib/utils'
import { FileIcon } from 'lucide-react'
import { errorText } from '../utils'
import { PrFileDiff } from './pr-file-diff'

type Load = { key: string } & ({ status: 'ready'; files: PrFiles } | { status: 'failed'; message: string })

const STATUS_LETTERS: Record<PrFileStatus, { letter: string; className: string }> = {
  added: { letter: 'A', className: 'text-git-added' },
  removed: { letter: 'D', className: 'text-git-deleted' },
  modified: { letter: 'M', className: 'text-git-modified' },
  renamed: { letter: 'R', className: 'text-git-modified' }
}

export const PrCodeTab = ({ pr, root }: { pr: PrDetail; root: string | null }) => {
  const { t } = useLingui()
  const openFile = useEditor((state) => state.openFile)

  const [load, setLoad] = useState<Load | null>(null)
  const [selected, setSelected] = useState<string | null>(null)

  const key = `${pr.baseOid}…${pr.headOid}`

  useEffect(() => {
    let isCurrent = true
    ipc
      .prFiles(pr.repo, pr.number, pr.baseOid, pr.headOid)
      .then((files) => {
        if (isCurrent) setLoad({ key, status: 'ready', files })
      })
      .catch((error: unknown) => {
        if (isCurrent) setLoad({ key, status: 'failed', message: errorText(error) })
      })
    return () => {
      isCurrent = false
    }
  }, [pr.repo, pr.number, pr.baseOid, pr.headOid, key])

  const handleOpenInEditor = (path: string) => {
    if (root === null) return
    openFile(joinPath(root, path))
    showPage('workspace')
  }

  const current = load?.key === key ? load : null
  if (current?.status === 'failed') {
    return <p className='p-4 text-sm text-destructive select-text'>{current.message}</p>
  }
  const files = current?.files.files ?? null
  const file = files?.find((candidate) => candidate.path === selected) ?? files?.[0] ?? null
  const target: ReviewTarget = { kind: 'pr', repo: pr.repo, number: pr.number, root }
  return (
    <div className='flex h-full min-h-0 flex-col'>
      {current?.status === 'ready' ? (
        <ReviewBar
          target={target}
          github={{ head: pr.headOid, base: current.files.mergeBase, files: current.files.files }}
        />
      ) : null}
      <div className='flex min-h-0 flex-1'>
        <div className='flex w-72 shrink-0 flex-col border-r'>
          <span className='flex h-8 shrink-0 items-center gap-1.5 px-3 label'>
            <Trans>Changed files</Trans>
            {files === null ? null : <span className='tabular-nums'>{files.length}</span>}
          </span>
          <ScrollArea className='min-h-0 flex-1 [&_[data-slot=scroll-area-viewport]>div]:block!'>
            {files === null ? (
              <div className='flex flex-col gap-2 p-3'>
                {Array.from({ length: 6 }, (_, index) => (
                  <Skeleton key={index} className='h-4 w-full' />
                ))}
              </div>
            ) : (
              <ul aria-label={t`Changed files`} className='flex flex-col p-1'>
                {files.map((candidate) => {
                  const status = STATUS_LETTERS[candidate.status]
                  const name = candidate.path.split('/').at(-1) ?? candidate.path
                  return (
                    <li key={candidate.path}>
                      <button
                        type='button'
                        title={candidate.path}
                        aria-current={candidate === file ? 'true' : undefined}
                        onClick={() => setSelected(candidate.path)}
                        className={cn(
                          'flex w-full items-center gap-2 rounded-md px-2 py-1 text-left text-xs focus-ring hover:bg-accent/60',
                          candidate === file && 'bg-accent'
                        )}
                      >
                        <span className={cn('w-3 shrink-0 font-mono font-semibold', status.className)}>
                          {status.letter}
                        </span>
                        <span className='flex min-w-0 flex-1 flex-col'>
                          <span className='truncate text-foreground'>{name}</span>
                          <span className='truncate text-[11px] text-muted-foreground'>{candidate.path}</span>
                        </span>
                        <span className='flex shrink-0 gap-1 font-mono tabular-nums'>
                          <span className='text-diff-added'>+{formatCount(candidate.additions)}</span>
                          <span className='text-diff-deleted'>−{formatCount(candidate.deletions)}</span>
                        </span>
                      </button>
                    </li>
                  )
                })}
              </ul>
            )}
          </ScrollArea>
          {root === null ? null : (
            <p className='shrink-0 border-t px-3 py-2 text-[11px] text-muted-foreground'>
              <Trans>Files open in the editor from {root}. Check out the branch first to run it.</Trans>
            </p>
          )}
        </div>
        <div className='flex min-w-0 flex-1 flex-col'>
          {file && current?.status === 'ready' ? (
            <>
              <div className='flex h-10 shrink-0 items-center gap-2 border-b px-3 text-xs text-muted-foreground'>
                <span className='min-w-0 flex-1 truncate font-mono text-foreground' title={file.path}>
                  {file.previousPath ? `${file.previousPath} → ${file.path}` : file.path}
                </span>
                <Button
                  size='sm'
                  variant='outline'
                  disabled={root === null || file.status === 'removed'}
                  onClick={() => handleOpenInEditor(file.path)}
                >
                  <FileIcon />
                  <Trans>Open in editor</Trans>
                </Button>
              </div>
              <DiffFold key={file.path} root={root} path={file.path} lines={file.additions + file.deletions}>
                <PrFileDiff
                  key={file.path}
                  repo={pr.repo}
                  base={current.files.mergeBase}
                  head={pr.headOid}
                  file={file}
                  reviewKey={reviewKey(target)}
                />
              </DiffFold>
            </>
          ) : null}
        </div>
      </div>
    </div>
  )
}
