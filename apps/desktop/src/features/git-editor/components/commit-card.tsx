import { Trans, useLingui } from '@lingui/react/macro'
import { useEffect, useRef, useState } from 'react'
import type { KeyboardEvent } from 'react'
import { Button } from '@/components/ui/button'
import { copyToClipboard } from '@/features/sidebar/utils'
import { useNow } from '@/hooks/use-now'
import { formatDateTime, longAgo } from '@/lib/dates'
import { ipc } from '@/lib/ipc'
import type { GitBlamedCommit } from '@/lib/ipc'
import { CopyIcon, FileDiffIcon, HistoryIcon } from 'lucide-react'
import { openHistory } from '../history'
import { openCommit, shortId } from '../versions'

type CommitCardProps = {
  commit: GitBlamedCommit
  root: string
  path: string
  hasFocus: boolean
  onClose: () => void
}

export const CommitCard = ({ commit, root, path, hasFocus, onClose }: CommitCardProps) => {
  const { t } = useLingui()
  const now = useNow()
  const { id, author, mail, time, summary } = commit

  const cardRef = useRef<HTMLDivElement>(null)
  const [message, setMessage] = useState(summary)

  useEffect(() => {
    let isOver = false
    ipc.gitCommitMessage(root, id).then(
      (text) => {
        if (!isOver) setMessage(text)
      },
      (error: unknown) => console.error('Could not read the commit message', error)
    )
    return () => {
      isOver = true
    }
  }, [root, id])

  useEffect(() => {
    if (!hasFocus) return
    // The tooltip has no place yet, and focusing it there would scroll the editor to its corner.
    const frame = requestAnimationFrame(() => cardRef.current?.focus({ preventScroll: true }))
    return () => cancelAnimationFrame(frame)
  }, [hasFocus])

  const handleKeyDown = (event: KeyboardEvent) => {
    if (event.key !== 'Escape' || event.defaultPrevented) return
    event.preventDefault()
    onClose()
  }

  const short = shortId(id)
  const at = time * 1000
  const [title = summary, ...rest] = message.split('\n')
  const body = rest.join('\n').trim()
  return (
    <div
      ref={cardRef}
      role='dialog'
      aria-label={t`Commit ${short}`}
      tabIndex={-1}
      onKeyDown={handleKeyDown}
      className='flex w-96 max-w-[80vw] flex-col gap-2 p-3 font-sans text-[13px] whitespace-normal outline-none select-text'
    >
      <div className='flex flex-col'>
        <span className='font-medium break-words' title={mail}>
          {author}
        </span>
        <span className='text-xs text-muted-foreground'>
          {longAgo(at, now)} · {formatDateTime(at)}
        </span>
      </div>
      <p className='font-medium break-words'>{title}</p>
      {body ? (
        <p className='max-h-40 overflow-y-auto text-xs break-words whitespace-pre-wrap text-muted-foreground'>{body}</p>
      ) : null}
      <div className='flex flex-wrap items-center gap-1 border-t border-line pt-2 select-none'>
        <Button
          size='xs'
          variant='outline'
          onClick={() => {
            onClose()
            openCommit(path, root, commit, true)
          }}
        >
          <FileDiffIcon />
          <Trans>Show changes</Trans>
        </Button>
        <Button
          size='xs'
          variant='outline'
          onClick={() => {
            onClose()
            void openHistory(path, null)
          }}
        >
          <HistoryIcon />
          <Trans>File history</Trans>
        </Button>
        <Button
          size='xs'
          variant='ghost'
          aria-label={t`Copy the hash of commit ${short}`}
          className='ml-auto font-mono'
          onClick={() => void copyToClipboard(id, t`Commit hash`)}
        >
          {short}
          <CopyIcon />
        </Button>
      </div>
    </div>
  )
}
