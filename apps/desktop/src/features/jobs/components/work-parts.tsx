import { Trans, useLingui } from '@lingui/react/macro'
import { useMemo } from 'react'
import { StatusRing } from '@/components/status-ring'
import { PreviewCards } from '@/features/previews/components/preview-cards'
import { turnPreviews } from '@/features/previews/detect'
import { PathScopeContext } from '@/features/response-links/utils'
import { copyToClipboard, threadRingState } from '@/features/sidebar/utils'
import { openThreadById } from '@/features/threads/utils'
import { useWorkspace } from '@/features/workspace/store'
import { useJobDialogs } from '../dialogs'
import { jobTree } from '../engine'
import { changeRange } from '../review'
import type { Job } from '../types'
import { useChangedFiles, useJobCommits } from '../use-change'
import { DetailPart, TextButton } from './detail-part'
import { FileRow } from './job-diff'

const SHOWN_FILES = 8

export const ChangesPart = ({ job }: { job: Job }) => {
  const { t } = useLingui()
  const setReading = useJobDialogs((state) => state.setReading)
  const range = changeRange(job)
  const { value: files, error } = useChangedFiles(range)

  if (range === null) return null
  const count = files?.length ?? 0
  const more = count - SHOWN_FILES
  const read = (path: string | null) => setReading({ jobId: job.id, path })
  return (
    <DetailPart
      title={t`Changed files`}
      action={
        count === 0 ? null : (
          <TextButton onClick={() => read(null)}>
            <Trans>Read the change</Trans>
          </TextButton>
        )
      }
    >
      {error === null ? null : <p className='text-warn'>{error}</p>}
      {files?.length === 0 ? (
        <p className='text-muted-foreground'>
          <Trans>No file changed.</Trans>
        </p>
      ) : null}
      <ul className='-mx-3 flex flex-col'>
        {files?.slice(0, SHOWN_FILES).map((file) => (
          <li key={file.path}>
            <FileRow file={file} onClick={() => read(file.path)} />
          </li>
        ))}
      </ul>
      {more > 0 ? (
        <span>
          <TextButton onClick={() => read(null)}>
            <Trans>Show all {count}</Trans>
          </TextButton>
        </span>
      ) : null}
    </DetailPart>
  )
}

const SHOWN_COMMITS = 12

export const CommitsPart = ({ job }: { job: Job }) => {
  const { t } = useLingui()
  const { value: commits } = useJobCommits(job.work === null ? null : changeRange(job))

  if (!commits || commits.length === 0) return null
  const more = commits.length - SHOWN_COMMITS
  return (
    <DetailPart title={t`Commits`}>
      <ul className='flex flex-col gap-1'>
        {commits.slice(0, SHOWN_COMMITS).map(({ commit, summary }) => (
          <li key={commit} className='flex items-baseline gap-2.5'>
            <button
              type='button'
              title={t`Copy the commit`}
              onClick={() => void copyToClipboard(commit, t`Commit`)}
              className='shrink-0 rounded-[2px] font-mono text-[11.5px] text-muted-foreground focus-ring hover:text-foreground'
            >
              {commit.slice(0, 7)}
            </button>
            <span className='min-w-0 flex-1 wrap-anywhere text-fg2'>{summary}</span>
          </li>
        ))}
      </ul>
      {more > 0 ? (
        <p className='text-[12px] text-muted-foreground'>
          <Trans>and {more} more</Trans>
        </p>
      ) : null}
    </DetailPart>
  )
}

export const SubThreadsPart = ({ job }: { job: Job }) => {
  const { t } = useLingui()
  const threads = useWorkspace((state) => state.threads)

  const tree = useMemo(() => jobTree(threads, job.threadId).slice(1), [threads, job.threadId])
  if (tree.length === 0) return null
  return (
    <DetailPart title={t`Sub-threads`}>
      <ul className='flex flex-col'>
        {tree.map((thread) => (
          <li key={thread.id}>
            <button
              type='button'
              onClick={() => openThreadById(thread.id)}
              className='flex w-full items-center gap-2 rounded-[2px] py-1 text-left focus-ring hover:text-foreground'
            >
              <StatusRing state={threadRingState(thread, false)} className='size-3 shrink-0' />
              <span className='min-w-0 flex-1 truncate text-fg2'>{thread.title}</span>
            </button>
          </li>
        ))}
      </ul>
    </DetailPart>
  )
}

const SHOWN_PREVIEWS = 4

// Screenshots and pages its agent made or named, newest turn first, for as long as their files are there.
export const PreviewsPart = ({ job }: { job: Job }) => {
  const { t } = useLingui()
  const thread = useWorkspace((state) => state.threads.find((candidate) => candidate.id === job.threadId))
  const folder = useWorkspace((state) => state.projects.find((project) => project.id === job.projectId)?.path ?? null)

  const items = thread?.items
  const root = thread?.worktree ? thread.worktree.path : folder
  const previews = useMemo(() => {
    if (!items) return []
    const all = [...turnPreviews(items, root).values()].toReversed().flat()
    const seen = new Set<string>()
    return all.filter(({ path, kind }) => {
      if (kind === 'markdown' || kind === 'pdf' || seen.has(path)) return false
      seen.add(path)
      return true
    })
  }, [items, root])
  const scope = useMemo(() => ({ root, key: null }), [root])

  if (previews.length === 0 || root === null) return null
  return (
    <DetailPart title={t`Screenshots and pages`}>
      <PathScopeContext value={scope}>
        <PreviewCards root={root} previews={previews.slice(0, SHOWN_PREVIEWS)} />
      </PathScopeContext>
    </DetailPart>
  )
}
