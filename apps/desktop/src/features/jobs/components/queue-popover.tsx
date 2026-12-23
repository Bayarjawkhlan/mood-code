import { Plural, Trans, useLingui } from '@lingui/react/macro'
import { useEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { Command, CommandEmpty, CommandInput, CommandItem, CommandList } from '@/components/ui/command'
import { Input } from '@/components/ui/input'
import { Popover, PopoverAnchor, PopoverContent } from '@/components/ui/popover'
import { fromLocalInput, toLocalInput } from '@/features/schedules/utils'
import { useDateFormat } from '@/lib/dates'
import { cn } from '@/lib/utils'
import { ArrowLeftIcon, CheckIcon, ChevronRightIcon } from 'lucide-react'
import { cardOf, focusOpener, lastPlace } from '../board-dom'
import { useJobDialogs } from '../dialogs'
import type { JobAsk } from '../dialogs'
import { whenLabel } from '../labels'
import { useJobs } from '../store'
import { EVENING_HOUR, MORNING_HOUR, nextAt, nextHour } from '../times'
import { answerHow, offersAuto, planAfter, putBack, usualPlan } from '../utils'
import { AccessHint } from './access-hint'
import { AwakeHint } from './awake-hint'

type QueueAsk = Extract<JobAsk, { kind: 'queue' }>

const CARD_FALLBACK = { x: 0.5, y: 0.35 }

const boxOfCard = (jobId: string) => {
  const card = cardOf(jobId)
  if (card) return card.getBoundingClientRect()
  return new DOMRect(window.innerWidth * CARD_FALLBACK.x, window.innerHeight * CARD_FALLBACK.y, 0, 0)
}

export const QueuePopover = () => {
  const ask = useJobDialogs((state) => (state.ask?.kind === 'queue' ? state.ask : null))

  return ask ? <QueueChoices key={ask.jobId} ask={ask} /> : null
}

type Page = 'main' | 'after' | 'time'

const QueueChoices = ({ ask }: { ask: QueueAsk }) => {
  const { t } = useLingui()
  const jobs = useJobs((state) => state.jobs)
  const views = useJobs((state) => state.views)
  const { jobId, before } = ask
  const isAskMode = useJobs((state) => (state.landModes[before.projectId ?? ''] ?? 'ask') === 'ask')
  useDateFormat()

  const anchorRef = useRef({ getBoundingClientRect: () => boxOfCard(jobId) })
  const hasAnswered = useRef(false)
  const [now] = useState(() => Date.now())
  const [page, setPage] = useState<Page>('main')
  const [at, setAt] = useState(() => before.startAt ?? nextHour(now))
  const [picked, setPicked] = useState<ReadonlyArray<string>>(before.after)
  const [wantsAuto, setWantsAuto] = useState(
    () => before.projectId !== null && useJobDialogs.getState().autoIn.has(before.projectId)
  )

  const job = jobs.find((candidate) => candidate.id === jobId)
  const usual = useMemo(() => usualPlan(before), [before])
  const waves = useMemo(() => {
    const counts = new Map<number, { count: number; blocking: number }>()
    for (const other of jobs) {
      const view = views.get(other.id)
      if (other.id === jobId || other.projectId !== before.projectId || other.wave === null) continue
      if (!view || view.column === 'pending' || view.group === 'finished') continue
      const { count, blocking } = counts.get(other.wave) ?? { count: 0, blocking: 0 }
      counts.set(other.wave, { count: count + 1, blocking: blocking + (other.landed === null ? 1 : 0) })
    }
    return [...counts].sort(([a], [b]) => a - b)
  }, [jobs, views, jobId, before.projectId])

  const answer = (plan: Parameters<typeof answerHow>[0]) => {
    hasAnswered.current = true
    const isAsked = plan !== null && job !== undefined && offersAuto(job)
    if (isAsked && job.projectId !== null) useJobDialogs.getState().setAutoIn(job.projectId, wantsAuto)
    answerHow(plan, { runsOnAuto: isAsked && wantsAuto })
  }

  const handleOpenChange = (open: boolean) => {
    if (!open && !hasAnswered.current) answer(null)
  }

  // Also when the page was left with the question open. React mounts it twice in development, so it waits for that.
  const isMounted = useRef(false)
  useEffect(() => {
    isMounted.current = true
    return () => {
      isMounted.current = false
      queueMicrotask(() => {
        if (isMounted.current || hasAnswered.current) return
        if (useJobDialogs.getState().ask === ask) answerHow(null)
        else putBack(ask)
      })
    }
  }, [ask])

  const handleEscape = (event: KeyboardEvent) => {
    event.preventDefault()
    if (page === 'main') answer(null)
    else setPage('main')
  }

  const handleKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
    const choices = [...event.currentTarget.querySelectorAll<HTMLElement>('[data-choice]')]
    const index = choices.findIndex((choice) => choice === document.activeElement)
    const next = choices[index + (event.key === 'ArrowDown' ? 1 : -1)]
    if (!next) return
    event.preventDefault()
    next.focus()
  }

  const handleAfter = () => {
    const [first, ...rest] = picked
    if (first === undefined) return
    const plan = planAfter(before, first)
    const others = rest.map((id) => planAfter(before, id).wave ?? 0)
    answer({ ...plan, wave: Math.max(plan.wave ?? 1, ...others), after: [...picked] })
  }

  if (!job) return null
  const wave = job.wave ?? usual.wave ?? 1
  const newWave = Math.max(0, ...waves.map(([number]) => number)) + 1
  const aheadOf = (wanted: number) =>
    waves.reduce((sum, [number, { blocking }]) => (number < wanted ? sum + blocking : sum), 0)
  const ahead = aheadOf(wave)
  const beside = waves.find(([number]) => number === wave)?.[1].count ?? 0
  const evening = nextAt(EVENING_HOUR, now)
  const morning = nextAt(MORNING_HOUR, now)
  const allWaves = [...new Set([...waves.map(([number]) => number), newWave])].filter((number) => number !== wave)
  const nextWave = allWaves.find((number) => number > wave)
  const otherWaves = allWaves.filter((number) => number !== nextWave)
  const accessHint = (className?: string) => (
    <AccessHint job={job} wantsAuto={wantsAuto} onChange={setWantsAuto} className={className} />
  )
  return (
    <Popover open onOpenChange={handleOpenChange}>
      <PopoverAnchor virtualRef={anchorRef} />
      <PopoverContent
        side='right'
        align='start'
        sideOffset={8}
        collisionPadding={12}
        aria-label={t`When should it start?`}
        onEscapeKeyDown={handleEscape}
        // The menu it was opened from gives the focus back while it closes.
        onFocusOutside={(event) => event.preventDefault()}
        onCloseAutoFocus={(event) => {
          event.preventDefault()
          focusOpener(lastPlace(), jobId)
        }}
        className='w-72 gap-0 p-1'
      >
        {page === 'main' ? (
          <div onKeyDown={handleKeyDown} className='flex flex-col'>
            <p className='px-2 pt-1.5 pb-1 label'>
              <Trans>When should it start?</Trans>
            </p>
            <Choice
              autoFocus
              hint={
                ahead > 0 ? (
                  <Ahead count={ahead} isAskMode={isAskMode} />
                ) : beside > 0 ? (
                  <Plural
                    value={beside}
                    one={`In wave ${wave}, beside # other job`}
                    other={`In wave ${wave}, beside # other jobs`}
                  />
                ) : undefined
              }
              onSelect={() => answer({ wave, after: job.after, startAt: null })}
            >
              {ahead > 0 ? <Trans>In its turn, wave {wave}</Trans> : <Trans>As soon as there is room</Trans>}
            </Choice>
            {nextWave === undefined ? null : (
              <Choice
                hint={aheadOf(nextWave) === 0 ? undefined : <Ahead count={aheadOf(nextWave)} isAskMode={isAskMode} />}
                onSelect={() => answer({ wave: nextWave, after: job.after, startAt: null })}
              >
                <Trans>In the next wave, {nextWave}</Trans>
              </Choice>
            )}
            {otherWaves.length === 0 ? null : (
              <div className='flex flex-wrap items-center gap-1 px-2 pt-0.5 pb-1.5'>
                {otherWaves.map((number) => (
                  <button
                    key={number}
                    type='button'
                    onClick={() => answer({ wave: number, after: job.after, startAt: null })}
                    className='rounded-[3px] border border-line px-1.5 py-0.5 font-mono text-[11px] text-fg2 focus-ring hover:bg-raise hover:text-foreground'
                  >
                    {number === newWave ? <Trans>New wave {number}</Trans> : <Trans>Wave {number}</Trans>}
                  </button>
                ))}
              </div>
            )}
            <Choice hasMore onSelect={() => setPage('after')}>
              <Trans>After certain jobs…</Trans>
            </Choice>
            <Choice onSelect={() => answer({ wave: null, after: [], startAt: evening })}>
              {whenLabel(evening, now)}
            </Choice>
            <Choice onSelect={() => answer({ wave: null, after: [], startAt: morning })}>
              {whenLabel(morning, now)}
            </Choice>
            <Choice hasMore onSelect={() => setPage('time')}>
              <Trans>At another time…</Trans>
            </Choice>
            {accessHint('mx-2 my-1')}
            <AwakeHint at={morning} now={now} className='mx-2 mt-1 mb-1.5' />
          </div>
        ) : (
          <>
            <button
              type='button'
              onClick={() => setPage('main')}
              className='flex items-center gap-1 rounded-[3px] px-1.5 py-1.5 label focus-ring hover:text-foreground'
            >
              <ArrowLeftIcon className='size-3' />
              {page === 'after' ? <Trans>After certain jobs</Trans> : <Trans>At another time</Trans>}
            </button>
            {page === 'after' ? (
              <AfterPage jobId={jobId} picked={picked} onChange={setPicked} onDone={handleAfter} />
            ) : (
              <form
                onSubmit={(event) => {
                  event.preventDefault()
                  answer({ wave: null, after: [], startAt: at })
                }}
                className='flex flex-col gap-2 p-1.5'
              >
                <Input
                  autoFocus
                  type='datetime-local'
                  aria-label={t`Date and time`}
                  value={toLocalInput(at)}
                  onChange={(event) => setAt(fromLocalInput(event.target.value) ?? at)}
                />
                {at <= now ? (
                  <p className='text-[12px] text-muted-foreground'>
                    <Trans>That time has passed, so it starts right away.</Trans>
                  </p>
                ) : (
                  <>
                    {accessHint()}
                    <AwakeHint at={at} now={now} />
                  </>
                )}
                <Button type='submit' size='sm'>
                  <Trans>Plan it</Trans>
                </Button>
              </form>
            )}
          </>
        )}
      </PopoverContent>
    </Popover>
  )
}

// In Ask me a wave ends with the owner's merge, which nobody makes while they sleep.
const Ahead = ({ count, isAskMode }: { count: number; isAskMode: boolean }) =>
  isAskMode ? (
    <Plural
      value={count}
      one='Once you have merged or closed the # job before it'
      other='Once you have merged or closed the # jobs before it'
    />
  ) : (
    <Plural value={count} one='After # job before it' other='After # jobs before it' />
  )

type ChoiceProps = {
  autoFocus?: boolean
  hasMore?: boolean
  hint?: ReactNode
  onSelect: () => void
  children: ReactNode
}

const Choice = ({ autoFocus, hasMore, hint, onSelect, children }: ChoiceProps) => (
  <button
    type='button'
    data-choice
    autoFocus={autoFocus}
    onClick={onSelect}
    className='flex items-center gap-2 rounded-[3px] px-2 py-1.5 text-left text-[13px] text-foreground outline-none hover:bg-raise focus:bg-raise'
  >
    <span className='flex min-w-0 flex-1 flex-col'>
      {children}
      {hint ? <span className='text-[12px] text-muted-foreground'>{hint}</span> : null}
    </span>
    {hasMore ? <ChevronRightIcon className='size-3.5 text-muted-foreground' /> : null}
  </button>
)

type AfterPageProps = {
  jobId: string
  picked: ReadonlyArray<string>
  onChange: (picked: ReadonlyArray<string>) => void
  onDone: () => void
}

const AfterPage = ({ jobId, picked, onChange, onDone }: AfterPageProps) => {
  const { t } = useLingui()
  const jobs = useJobs((state) => state.jobs)
  const views = useJobs((state) => state.views)

  const projectId = jobs.find((job) => job.id === jobId)?.projectId
  const others = jobs
    .filter((job) => job.id !== jobId && views.get(job.id)?.group !== 'finished')
    .sort((a, b) => Number(b.projectId === projectId) - Number(a.projectId === projectId) || a.order - b.order)
  const toggle = (id: string) =>
    onChange(picked.includes(id) ? picked.filter((other) => other !== id) : [...picked, id])
  const count = picked.length
  return (
    <>
      <Command className='h-auto bg-transparent p-0'>
        <CommandInput autoFocus placeholder={t`Find a job`} />
        <CommandList className='max-h-56'>
          <CommandEmpty>
            <Trans>No other job to wait for</Trans>
          </CommandEmpty>
          {others.map((job) => (
            <CommandItem key={job.id} value={`${job.title} ${job.id}`} onSelect={() => toggle(job.id)}>
              <CheckIcon className={cn('size-3.5', !picked.includes(job.id) && 'opacity-0')} />
              <span className='truncate text-[13px]'>{job.title}</span>
            </CommandItem>
          ))}
        </CommandList>
      </Command>
      <Button size='sm' disabled={count === 0} onClick={onDone} className='m-1.5'>
        <Plural value={count} _0='Pick a job to wait for' one='Start after # job' other='Start after # jobs' />
      </Button>
    </>
  )
}
