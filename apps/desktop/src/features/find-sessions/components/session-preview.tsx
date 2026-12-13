import { Plural, Trans, useLingui } from '@lingui/react/macro'
import { useEffect, useMemo, useState } from 'react'
import type { ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { Spinner } from '@/components/ui/spinner'
import { ChatItemView, PromptLine } from '@/features/threads/components/chat-items'
import { ToolRun } from '@/features/threads/components/tool-run'
import { ledgerTurns } from '@/features/threads/tool-runs'
import type { TranscriptRow } from '@/features/threads/types'
import { formatDateTime, useDateFormat } from '@/lib/dates'
import { ipc } from '@/lib/ipc'
import type { CliTranscript, FoundSession } from '@/lib/ipc'
import { cn } from '@/lib/utils'
import { ArrowUpRightIcon } from 'lucide-react'
import { PREVIEW_TURNS } from '../constants'
import { homeShort, sessionKey, sourceLabel, transcriptItems } from '../sessions'

const NO_SKILLS: ReadonlySet<string> = new Set()

type Loaded = { key: string; transcript: CliTranscript | null; error: string | null }

type SessionPreviewProps = {
  session: FoundSession
  home: string
  onOpenThread: (() => void) | null
}

export const SessionPreview = ({ session, home, onOpenThread }: SessionPreviewProps) => {
  const { t } = useLingui()
  useDateFormat()

  const [loaded, setLoaded] = useState<Loaded | null>(null)

  const key = sessionKey(session)
  useEffect(() => {
    let isCurrent = true
    ipc
      .cliHistoryTranscript(session.source, session.id)
      .then((transcript) => {
        if (isCurrent) setLoaded({ key, transcript, error: null })
      })
      .catch((error: unknown) => {
        if (isCurrent) setLoaded({ key, transcript: null, error: String(error) })
      })
    return () => {
      isCurrent = false
    }
  }, [key, session.source, session.id])

  const current = loaded?.key === key ? loaded : null
  const turns = useMemo(
    () => (current?.transcript ? ledgerTurns(transcriptItems(current.transcript.entries), [], false) : []),
    [current]
  )

  const shown = turns.slice(0, PREVIEW_TURNS)
  const hidden =
    turns.filter((turn) => turn.number !== null).length - shown.filter((turn) => turn.number !== null).length
  const { branch } = session
  const folder = session.cwd === null ? t`no folder` : homeShort(session.cwd, home)
  const facts = [formatDateTime(session.updatedAt), session.model].filter((fact) => fact !== null)
  return (
    <div className='flex min-h-0 flex-1 flex-col'>
      <header className='flex flex-col gap-1.5 border-b border-line px-5 py-4'>
        <p className='flex flex-wrap items-center gap-x-2 font-mono text-[11px] text-muted-foreground'>
          <span className='tracking-[0.08em] text-fg2 uppercase'>{sourceLabel(session.source)}</span>
          <span>{facts[0]}</span>
          <span>
            · <Plural value={session.turns} one='# turn' other='# turns' />
          </span>
          {facts[1] ? <span>· {facts[1]}</span> : null}
        </p>
        <h3 className='text-[15px] leading-6 font-medium'>{session.title}</h3>
        <p className='flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-[11px] text-muted-foreground'>
          <span className={cn(!session.cwdExists && session.cwd !== null && 'line-through')}>{folder}</span>
          {branch ? (
            <span>
              <Trans>branch {branch}</Trans>
            </span>
          ) : null}
          {session.canResume ? (
            <span className='text-ok'>
              <Trans>can resume · session id kept</Trans>
            </span>
          ) : (
            <span>
              <Trans>read only</Trans>
            </span>
          )}
          {onOpenThread ? (
            <Button variant='ghost' size='xs' className='ml-auto font-sans' onClick={onOpenThread}>
              <Trans>Open thread</Trans>
              <ArrowUpRightIcon />
            </Button>
          ) : null}
        </p>
      </header>
      <div className='min-h-0 flex-1 overflow-y-auto px-5 py-4'>
        {current === null ? (
          <Spinner className='size-4 text-muted-foreground' />
        ) : current.error !== null ? (
          <p className='text-[13px] text-bad'>{current.error}</p>
        ) : (
          <div className='flex flex-col gap-5'>
            {shown.map((turn) => (
              <section key={turn.id} className='grid grid-cols-[32px_minmax(0,1fr)] gap-x-1'>
                <span className='font-mono text-[12px] leading-6 text-fg2 tabular-nums'>
                  {turn.number === null ? null : String(turn.number).padStart(2, '0')}
                </span>
                <div className='flex min-w-0 flex-col gap-2'>
                  {turn.prompt ? <PromptLine item={turn.prompt} skillNames={NO_SKILLS} /> : null}
                  {turn.rows.map(renderRow)}
                </div>
              </section>
            ))}
            {hidden > 0 ? (
              <p className='pl-[36px] font-mono text-[11.5px] text-muted-foreground'>
                <Plural value={hidden} one='+ # more turn' other='+ # more turns' />
              </p>
            ) : null}
          </div>
        )}
      </div>
    </div>
  )
}

const renderRow = (row: TranscriptRow): ReactNode => {
  switch (row.kind) {
    case 'item':
      return row.item.kind === 'assistant' || row.item.kind === 'tool' ? (
        <ChatItemView key={row.item.id} item={row.item} />
      ) : null
    case 'run':
      return <ToolRun key={row.id} items={row.items} isFlat />
    case 'work':
      return (
        <div key={row.id} className='flex flex-col gap-2'>
          {row.rows.map(renderRow)}
        </div>
      )
    case 'subagents':
      return null
  }
}
