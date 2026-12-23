import { Plural, Trans, useLingui } from '@lingui/react/macro'
import { useEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { formatCount } from '@/features/git/utils'
import { NotedDiff } from '@/features/review-notes/components/noted-diff'
import type { FileVersions } from '@/features/review-notes/notes'
import { useReviewNotes } from '@/features/review-notes/store'
import { IconButton } from '@/features/shortcuts/components/icon-button'
import { useWorkspace } from '@/features/workspace/store'
import { ipc } from '@/lib/ipc'
import type { PrFile } from '@/lib/ipc'
import { cn } from '@/lib/utils'
import { XIcon } from 'lucide-react'
import { focusOpener, lastPlace } from '../board-dom'
import { useJobDialogs } from '../dialogs'
import { changeRange, jobReviewKey } from '../review'
import type { ChangeRange } from '../review'
import { useJobs } from '../store'
import type { Job } from '../types'
import { useChangedFiles, useLoaded } from '../use-change'

// The job's whole change, one file at a time. Notes on its lines go to the agent with Ask for changes.
export const JobDiff = () => {
  const reading = useJobDialogs((state) => state.reading)
  const job = useJobs((state) => state.jobs.find((candidate) => candidate.id === reading?.jobId))
  const range = job ? changeRange(job) : null

  if (!job || !reading || range === null) return null
  return <DiffPage key={job.id} job={job} range={range} first={reading.path} />
}

type DiffPageProps = { job: Job; range: ChangeRange; first: string | null }

const DiffPage = ({ job, range, first }: DiffPageProps) => {
  const { t } = useLingui()
  const setReading = useJobDialogs((state) => state.setReading)
  const setAsk = useJobDialogs((state) => state.setAsk)
  const notes = useReviewNotes((state) => state.reviews[jobReviewKey(job.id)])
  const hasThread = useWorkspace((state) => state.threads.some((thread) => thread.id === job.threadId))
  const isOpen = useJobs((state) => state.views.get(job.id)?.isOpen === true)

  const pageRef = useRef<HTMLElement>(null)
  const [opener] = useState(lastPlace)
  const [selected, setSelected] = useState(first)
  const { value: files, error } = useChangedFiles(range)

  useEffect(() => pageRef.current?.focus({ preventScroll: true }), [])

  const close = () => {
    setReading(null)
    focusOpener(opener, job.id)
  }

  const file = files?.find((candidate) => candidate.path === selected) ?? files?.[0] ?? null
  const count = notes?.length ?? 0
  return (
    <section
      ref={pageRef}
      tabIndex={-1}
      aria-label={t`Changes of ${job.title}`}
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || event.defaultPrevented) return
        event.preventDefault()
        close()
      }}
      className='absolute inset-0 z-20 flex flex-col bg-background outline-none'
    >
      <header className='flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1.5 border-b border-line px-5 py-2'>
        <h2 className='min-w-40 flex-1 truncate text-[13px] font-semibold text-foreground' title={job.title}>
          {job.title}
        </h2>
        {count === 0 ? (
          <span className='text-[12px] text-muted-foreground'>
            <Trans>Mark lines to write a note on them.</Trans>
          </span>
        ) : (
          <span className='text-[12px] text-fg2'>
            <Plural value={count} one='# note' other='# notes' />
          </span>
        )}
        {hasThread ? (
          <Button
            size='sm'
            variant={count === 0 ? 'outline' : 'default'}
            disabled={isOpen}
            onClick={() => setAsk({ kind: 'reopen', jobId: job.id })}
          >
            <Trans>Ask for changes…</Trans>
          </Button>
        ) : null}
        <IconButton label={t`Close`} size='icon-xs' onClick={close}>
          <XIcon />
        </IconButton>
      </header>
      {error === null ? null : <p className='px-5 py-4 text-[13px] text-warn'>{error}</p>}
      {files?.length === 0 ? (
        <p className='px-5 py-4 text-[13px] text-muted-foreground'>
          <Trans>No file changed.</Trans>
        </p>
      ) : null}
      <div className='flex min-h-0 flex-1'>
        <nav aria-label={t`Changed files`} className='w-56 shrink-0 overflow-y-auto border-r border-line py-1.5'>
          {files?.map((candidate) => (
            <FileRow
              key={candidate.path}
              file={candidate}
              isCurrent={candidate === file}
              hasNote={notes?.some((note) => note.path === candidate.path) === true}
              onClick={() => setSelected(candidate.path)}
            />
          ))}
        </nav>
        <div className='flex min-w-0 flex-1 flex-col'>
          {file ? <FileDiff key={file.path} range={range} file={file} reviewKey={jobReviewKey(job.id)} /> : null}
        </div>
      </div>
    </section>
  )
}

type FileRowProps = { file: PrFile; isCurrent?: boolean; hasNote?: boolean; onClick: () => void }

export const FileRow = ({ file, isCurrent = false, hasNote = false, onClick }: FileRowProps) => {
  const { t } = useLingui()

  const { path, previousPath, additions, deletions, status } = file
  const cut = path.lastIndexOf('/') + 1
  return (
    <button
      type='button'
      title={previousPath === null ? path : `${previousPath} → ${path}`}
      aria-current={isCurrent ? 'true' : undefined}
      onClick={onClick}
      className={cn(
        'flex w-full items-baseline gap-2 px-3 py-1 text-left font-mono text-[11.5px] focus-ring hover:bg-raise',
        isCurrent && 'bg-raise'
      )}
    >
      <span className='flex min-w-0 flex-1'>
        <span
          className={cn(
            'max-w-full shrink-0 truncate text-foreground',
            status === 'removed' && 'text-muted-foreground line-through'
          )}
        >
          {path.slice(cut)}
        </span>
        <span className='min-w-0 truncate pl-1.5 text-muted-foreground'>{path.slice(0, cut - 1)}</span>
      </span>
      {hasNote ? <span role='img' aria-label={t`Has notes`} className='size-1.5 rounded-full bg-warn' /> : null}
      <span className='flex shrink-0 gap-1 tabular-nums'>
        <span className='text-diff-added'>+{formatCount(additions)}</span>
        <span className='text-diff-deleted'>−{formatCount(deletions)}</span>
      </span>
    </button>
  )
}

const readVersions = async ({ root, from, to }: ChangeRange, file: PrFile): Promise<FileVersions> => {
  const [original, modified] = await Promise.all([
    file.status === 'added' ? null : ipc.jobFileAt(root, from, file.previousPath ?? file.path),
    file.status === 'removed' ? null : ipc.jobFileAt(root, to, file.path)
  ])
  return { original: original ?? '', modified: modified ?? '' }
}

const FileDiff = ({ range, file, reviewKey }: { range: ChangeRange; file: PrFile; reviewKey: string }) => {
  const { value, error } = useLoaded(`${range.from}:${range.to}:${file.path}`, () => readVersions(range, file))

  if (error !== null) return <p className='px-5 py-4 text-[13px] text-muted-foreground'>{error}</p>
  return <NotedDiff path={file.path} versions={value} reviewKey={reviewKey} />
}
