import { Plural, Trans, useLingui } from '@lingui/react/macro'
import { useState } from 'react'
import { toast } from 'sonner'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { ButtonGroup } from '@/components/ui/button-group'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Spinner } from '@/components/ui/spinner'
import { useEditor } from '@/features/editor/store'
import { IconTooltip } from '@/features/shortcuts/components/icon-button'
import { AgentLogo } from '@/features/threads/components/agent-logo'
import { useWorkspace } from '@/features/workspace/store'
import type { Thread } from '@/features/workspace/types'
import type { PrFile } from '@/lib/ipc'
import { cn } from '@/lib/utils'
import { ChevronDownIcon, MessageSquareShareIcon, MessageSquareTextIcon, SendIcon } from 'lucide-react'
import { rangeLabel } from '../notes'
import { reviewKey, useReviewNotes } from '../store'
import type { ReviewNote, ReviewTarget } from '../types'
import { defaultThread, discardReview, postReview, sendReview, threadChoices } from '../utils'

// The pull request's head and merge base the notes were written against, and its files, for Post to GitHub.
type GithubReview = { head: string; base: string; files: ReadonlyArray<PrFile> }

type ReviewBarProps = { target: ReviewTarget; github?: GithubReview; className?: string }

const pickDefault = (target: ReviewTarget, notes: ReadonlyArray<ReviewNote>) => {
  const { projects, threads, viewingThreadId } = useWorkspace.getState()
  return defaultThread(threadChoices(projects, threads, viewingThreadId, target), viewingThreadId, target, notes)
}

type ReviewMenuProps = { target: ReviewTarget; notes: ReadonlyArray<ReviewNote>; onPick: (thread: Thread) => void }

const ThreadItems = ({ target, notes, onPick }: ReviewMenuProps) => {
  const projects = useWorkspace((state) => state.projects)
  const threads = useWorkspace((state) => state.threads)
  const viewingThreadId = useWorkspace((state) => state.viewingThreadId)

  const choices = threadChoices(projects, threads, viewingThreadId, target)
  const preferred = defaultThread(choices, viewingThreadId, target, notes)
  if (choices.length === 0) {
    return (
      <p className='px-2 py-1.5 text-xs text-muted-foreground'>
        <Trans>No threads yet. Start one to send it notes.</Trans>
      </p>
    )
  }
  return choices.map((thread) => (
    <DropdownMenuItem key={thread.id} onSelect={() => onPick(thread)}>
      <AgentLogo agent={thread.agent} className='size-3.5' />
      <span className='min-w-0 flex-1 truncate'>{thread.title}</span>
      {thread === preferred ? (
        <span className='text-[11px] text-muted-foreground'>
          <Trans>Default</Trans>
        </span>
      ) : null}
    </DropdownMenuItem>
  ))
}

const NoteList = ({ target, notes }: { target: ReviewTarget; notes: ReadonlyArray<ReviewNote> }) => {
  const openDiff = useEditor((state) => state.openDiff)

  return (
    <ul className='flex max-h-80 flex-col gap-0.5 overflow-y-auto'>
      {notes.map((note) => (
        <li key={note.id}>
          <button
            type='button'
            disabled={target.kind !== 'local'}
            onClick={() => {
              if (target.kind === 'local') openDiff(target.root, note.path)
            }}
            className='flex w-full flex-col gap-0.5 rounded-md px-2 py-1 text-left text-xs focus-ring enabled:hover:bg-accent'
          >
            <span className='flex items-center gap-1.5 text-muted-foreground'>
              <span className='min-w-0 truncate font-mono'>
                {note.path}:{rangeLabel(note)}
              </span>
              {note.outdated ? (
                <Badge variant='outline' className='h-4 px-1.5 text-[10px] text-git-modified'>
                  <Trans>Outdated</Trans>
                </Badge>
              ) : null}
            </span>
            <span className='line-clamp-2 text-foreground'>{note.text}</span>
          </button>
        </li>
      ))}
    </ul>
  )
}

export const ReviewBar = ({ target, github, className }: ReviewBarProps) => {
  const { t } = useLingui()
  const notes = useReviewNotes((state) => state.reviews[reviewKey(target)])

  const [busy, setBusy] = useState<'send' | 'post' | null>(null)

  const handleSend = async (thread: Thread | null) => {
    if (!notes) return
    const chosen = thread ?? pickDefault(target, notes)
    if (!chosen) {
      toast.error(t`No thread to send the notes to. Start one first.`)
      return
    }
    setBusy('send')
    await sendReview(target, chosen).finally(() => setBusy(null))
  }

  const handlePost = async () => {
    if (!github || target.kind !== 'pr') return
    setBusy('post')
    await postReview(target, github.head, github.base, github.files).finally(() => setBusy(null))
  }

  if (!notes || notes.length === 0) return null

  const count = notes.length
  const outdated = notes.filter((note) => note.outdated).length
  return (
    <div
      role='region'
      aria-label={t`Pending review`}
      className={cn('flex h-9 shrink-0 items-center gap-1.5 border-b bg-sidebar px-2 text-xs', className)}
    >
      <Popover>
        <PopoverTrigger asChild>
          <Button size='xs' variant='ghost' className='min-w-0'>
            <MessageSquareTextIcon />
            <Plural value={count} one='# note' other='# notes' />
            {outdated > 0 ? (
              <span className='text-git-modified'>
                · <Trans>{outdated} outdated</Trans>
              </span>
            ) : null}
          </Button>
        </PopoverTrigger>
        <PopoverContent align='start' className='w-96 p-1'>
          <NoteList target={target} notes={notes} />
        </PopoverContent>
      </Popover>
      <span className='ml-auto' />
      <ButtonGroup>
        <Button size='xs' disabled={busy !== null} onClick={() => void handleSend(null)}>
          {busy === 'send' ? <Spinner /> : <SendIcon />}
          <Trans>Send to agent</Trans>
        </Button>
        <DropdownMenu>
          <IconTooltip label={t`Choose a thread`}>
            <DropdownMenuTrigger asChild>
              <Button size='icon-xs' aria-label={t`Choose a thread`} disabled={busy !== null}>
                <ChevronDownIcon />
              </Button>
            </DropdownMenuTrigger>
          </IconTooltip>
          <DropdownMenuContent align='end' className='w-72'>
            <DropdownMenuLabel className='text-xs'>
              <Trans>Send to thread</Trans>
            </DropdownMenuLabel>
            <ThreadItems target={target} notes={notes} onPick={(thread) => void handleSend(thread)} />
          </DropdownMenuContent>
        </DropdownMenu>
      </ButtonGroup>
      {github ? (
        <Button size='xs' variant='outline' disabled={busy !== null} onClick={() => void handlePost()}>
          {busy === 'post' ? <Spinner /> : <MessageSquareShareIcon />}
          <Trans>Post to GitHub</Trans>
        </Button>
      ) : null}
      <Button size='xs' variant='ghost' disabled={busy !== null} onClick={() => discardReview(target)}>
        <Trans>Discard</Trans>
      </Button>
    </div>
  )
}
