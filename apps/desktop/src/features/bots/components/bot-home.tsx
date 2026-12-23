import { Trans, useLingui } from '@lingui/react/macro'
import { openUrl } from '@tauri-apps/plugin-opener'
import { useState } from 'react'
import { useNavigate } from '@tanstack/react-router'
import { AccessNotches } from '@/components/access-notches'
import { StatusRing } from '@/components/status-ring'
import { Button } from '@/components/ui/button'
import { approvalVerb } from '@/features/inbox/utils'
import { useProviders } from '@/features/models/store'
import { providerLabel } from '@/features/models/utils'
import { latestPullRequest } from '@/features/pull-requests/utils'
import { formatWhen } from '@/features/schedules/labels'
import { ACCESS_OPTIONS } from '@/features/settings/constants'
import { threadRingState } from '@/features/sidebar/utils'
import { usePendingApprovals, usePendingQuestions } from '@/features/threads/store'
import type { PendingApproval, PendingQuestion } from '@/features/threads/types'
import { answerApproval } from '@/features/threads/utils'
import { useWorkspace } from '@/features/workspace/store'
import type { Thread, UserItem } from '@/features/workspace/types'
import { lastActivityAt } from '@/features/workspace/utils'
import { timeAgo, useDateFormat } from '@/lib/dates'
import { useTranslate } from '@/lib/i18n'
import type { ApprovalDecision, Bot } from '@/lib/ipc'
import { cn } from '@/lib/utils'
import { ActivityIcon, ArrowRightIcon, CircleHelpIcon, ClockIcon, MessageSquareIcon, ShieldIcon } from 'lucide-react'
import { HOME_TRIGGERS_SHOWN } from '../constants'
import { faceOf } from '../faces'
import { starterWhenLabel } from '../starter-labels'
import { useBots } from '../store'
import { sourceTag, triggerWhenLabel, useBotNeedsYou, useNextRuns } from '../utils'
import { chatOf, openStarters, workersOf } from '../views'
import { BotAvatar } from './bot-avatar'
import { SourceTag } from './source-tag'

export const BotHome = ({ bot, now }: { bot: Bot; now: number }) => {
  const navigate = useNavigate()
  const translate = useTranslate()

  const threads = useWorkspace((state) => state.threads)
  const instance = useProviders((state) => state.instances.find((item) => item.id === bot.instanceId) ?? null)
  const setSection = useBots((state) => state.setSection)
  const needsYou = useBotNeedsYou(bot.id)

  const handleOpen = (threadId: string) => {
    if (chatOf(threads, bot.id)?.id === threadId) setSection(bot.id, 'chat')
    else void navigate({ to: '/threads/$threadId', params: { threadId } })
  }

  const workers = workersOf(threads, bot.id)
  const chat = chatOf(threads, bot.id)
  const asking = chat ? [chat, ...workers] : workers
  const level = Math.max(
    0,
    ACCESS_OPTIONS.findIndex((option) => option.id === bot.accessOwner)
  )
  const accessLabel = translate(ACCESS_OPTIONS[level]?.label ?? ACCESS_OPTIONS[0].label)
  const agent = instance ? `${providerLabel(instance.kind)} · ${instance.displayName}` : bot.instanceId
  const name = bot.name
  return (
    <div className='h-full overflow-y-auto'>
      <div className='mx-auto flex max-w-6xl flex-col gap-8 px-8 py-7'>
        <header className='flex items-start gap-4'>
          <BotAvatar face={faceOf(bot)} size='xl' />
          <div className='flex min-w-0 flex-1 flex-col gap-1'>
            <h1 className='text-lg font-medium'>{name}</h1>
            <p className='text-[13.5px] text-fg2'>
              {bot.purpose ?? (
                <button type='button' className='path-link' onClick={() => setSection(bot.id, 'soul')}>
                  <Trans>Say who {name} is in SOUL.md</Trans>
                </button>
              )}
            </p>
            <p className='flex flex-wrap items-center gap-2 font-mono text-[11.5px] text-muted-foreground'>
              <span>{agent}</span>
              {bot.model ? <span>· {bot.model}</span> : null}
              <span className='flex items-center gap-1.5'>
                <AccessNotches level={level} />
                {accessLabel}
              </span>
              <span>{bot.projects.map((project) => project.name).join(', ')}</span>
            </p>
          </div>
          <Button variant='secondary' onClick={() => setSection(bot.id, 'chat')}>
            <MessageSquareIcon data-icon='inline-start' />
            <Trans>Message {name}</Trans>
          </Button>
        </header>

        <div className='grid grid-cols-1 gap-x-10 gap-y-8 lg:grid-cols-[minmax(0,1fr)_17rem]'>
          <div className='flex min-w-0 flex-col gap-8'>
            <section className='flex flex-col gap-2'>
              <h2 className='label'>
                <Trans>Needs you</Trans> {needsYou > 0 ? <span className='text-warn'>{needsYou}</span> : null}
              </h2>
              {needsYou === 0 ? (
                <p className='text-[13px] text-muted-foreground'>
                  <Trans>Nothing waits for you. Approvals and questions from {name} and its workers show here.</Trans>
                </p>
              ) : (
                <>
                  {asking.map((thread) => (
                    <ThreadRequests
                      key={thread.id}
                      thread={thread}
                      isChat={thread.id === chat?.id}
                      onOpen={handleOpen}
                    />
                  ))}
                  <p className='text-[12px] text-muted-foreground'>
                    <Trans>These are in your Inbox and on your phone too.</Trans>
                  </p>
                </>
              )}
            </section>

            <section className='flex flex-col gap-2'>
              <h2 className='label'>
                <Trans>Working on</Trans> {workers.length > 0 ? workers.length : null}
              </h2>
              {workers.length === 0 ? (
                <p className='text-[13px] text-muted-foreground'>
                  <Trans>
                    No workers yet. Ask {name} for a code change in its chat or on GitHub and it starts one.
                  </Trans>
                </p>
              ) : (
                <>
                  <ul className='flex flex-col border-t border-line'>
                    {workers.map((thread) => (
                      <WorkerRow key={thread.id} thread={thread} now={now} onOpen={handleOpen} />
                    ))}
                  </ul>
                  <p className='text-[12px] text-muted-foreground'>
                    <Trans>Each worker is a sub-thread of {name}, in its own worktree when it changes code.</Trans>
                  </p>
                </>
              )}
            </section>
          </div>
          <div className='flex flex-col gap-8'>
            <ReachFrom bot={bot} />
            <HomeTriggers bot={bot} now={now} />
          </div>
        </div>
      </div>
    </div>
  )
}

type ThreadRequestsProps = { thread: Thread; isChat: boolean; onOpen: (threadId: string) => void }

const ThreadRequests = ({ thread, isChat, onOpen }: ThreadRequestsProps) => {
  const approvals = usePendingApprovals(thread.id)
  const questions = usePendingQuestions(thread.id)

  return (
    <>
      {approvals.map((approval) => (
        <ApprovalCard key={approval.requestId} thread={thread} isChat={isChat} approval={approval} />
      ))}
      {questions.map((question) => (
        <QuestionCard key={question.requestId} thread={thread} isChat={isChat} question={question} onOpen={onOpen} />
      ))}
    </>
  )
}

const Source = ({ thread, isChat }: { thread: Thread; isChat: boolean }) => {
  const title = thread.title
  const prompt = isChat ? thread.items.findLast((item): item is UserItem => item.kind === 'user') : undefined
  const request = prompt?.request
  if (request?.requester && request.reference) {
    const who = `@${request.requester}`
    const where = request.reference
    return (
      <p className='flex items-center gap-1.5 text-[12px] text-muted-foreground'>
        <SourceTag tag={sourceTag(request.source)} />
        <Trans>
          {who} on {where}
        </Trans>
      </p>
    )
  }
  if (thread.bot?.role === 'worker' && thread.bot.requester !== null) {
    const requester = thread.bot.requester
    return (
      <p className='flex items-center gap-1.5 text-[12px] text-muted-foreground'>
        <SourceTag tag={sourceTag(thread.bot.source)} />
        <Trans>
          {requester} · worker “{title}”
        </Trans>
      </p>
    )
  }
  return (
    <p className='flex items-center gap-1.5 text-[12px] text-muted-foreground'>
      <SourceTag tag='CH' />
      {isChat ? <Trans>You, in chat</Trans> : <Trans>You, in chat · worker “{title}”</Trans>}
    </p>
  )
}

const ReachFrom = ({ bot }: { bot: Bot }) => {
  const status = useBots((state) => state.github[bot.id] ?? null)
  const setSection = useBots((state) => state.setSection)

  const isListening = bot.github.enabled && bot.github.repos.length > 0 && !bot.paused
  const repos = bot.github.repos.join(', ')
  const isBad = status?.state === 'error' || status?.state === 'signedOut'
  return (
    <aside className='flex flex-col gap-2'>
      <h2 className='label'>
        <Trans>Reach it from</Trans>
      </h2>
      <ul className='flex flex-col border-t border-line text-[13px]'>
        <li className='flex h-9 items-center gap-2.5 border-b border-line'>
          <SourceTag tag='CH' />
          <span className='flex-1'>
            <Trans>Chat</Trans>
          </span>
          <span aria-hidden className='size-1.5 rounded-full bg-ok' />
        </li>
        <li className='flex min-h-9 items-center gap-2.5 border-b border-line py-1.5'>
          <SourceTag tag='GH' />
          <span className='flex min-w-0 flex-1 flex-col'>
            <Trans>GitHub</Trans>
            {isListening ? (
              <span className='truncate font-mono text-[11px] text-muted-foreground'>{repos}</span>
            ) : (
              <span className='text-[11.5px] text-muted-foreground'>
                <Trans>Off</Trans>
              </span>
            )}
          </span>
          <span
            aria-hidden
            className={cn(
              'size-1.5 shrink-0 rounded-full',
              !isListening && 'bg-line2',
              isListening && isBad && 'bg-bad',
              isListening && !isBad && status?.state === 'rateLimited' && 'bg-warn',
              isListening && !isBad && status?.state !== 'rateLimited' && 'bg-ok'
            )}
          />
        </li>
      </ul>
      <button
        type='button'
        onClick={() => setSection(bot.id, 'access')}
        className='flex w-fit items-center gap-1 text-[12.5px] text-fg2 underline-offset-2 focus-ring hover:underline'
      >
        <Trans>Access and who can ask</Trans>
        <ArrowRightIcon aria-hidden className='size-3.5' />
      </button>
    </aside>
  )
}

type ApprovalCardProps = { thread: Thread; isChat: boolean; approval: PendingApproval }

const ApprovalCard = ({ thread, isChat, approval }: ApprovalCardProps) => {
  const [answering, setAnswering] = useState<ApprovalDecision | null>(null)

  const handleAnswer = (decision: ApprovalDecision) => {
    if (answering) return
    setAnswering(decision)
    void answerApproval(thread.id, approval.requestId, decision)
  }

  const verb = approvalVerb(approval.kind, approval.tool)
  return (
    <article className='flex items-start gap-3 rounded-[3px] border border-line bg-panel px-4 py-3'>
      <ShieldIcon aria-hidden className='mt-0.5 size-4 shrink-0 text-warn' />
      <div className='flex min-w-0 flex-1 flex-col gap-1.5'>
        <h3 className='text-[13.5px] font-medium'>
          <Trans>{verb}: the agent asks first</Trans>
        </h3>
        {approval.detail ? (
          <pre className='max-h-28 overflow-auto rounded-[3px] bg-raise px-2 py-1.5 font-mono text-[12px] whitespace-pre-wrap text-fg2'>
            {approval.detail}
          </pre>
        ) : null}
        <Source thread={thread} isChat={isChat} />
      </div>
      <div className='flex shrink-0 gap-1.5'>
        <Button size='sm' variant='secondary' disabled={answering !== null} onClick={() => handleAnswer('deny')}>
          <Trans>Deny</Trans>
        </Button>
        <Button size='sm' disabled={answering !== null} onClick={() => handleAnswer('once')}>
          <Trans>Approve</Trans>
        </Button>
      </div>
    </article>
  )
}

type QuestionCardProps = {
  thread: Thread
  isChat: boolean
  question: PendingQuestion
  onOpen: (threadId: string) => void
}

const QuestionCard = ({ thread, isChat, question, onOpen }: QuestionCardProps) => {
  const [first] = question.questions
  return (
    <article className='flex items-start gap-3 rounded-[3px] border border-line bg-panel px-4 py-3'>
      <CircleHelpIcon aria-hidden className='mt-0.5 size-4 shrink-0 text-warn' />
      <div className='flex min-w-0 flex-1 flex-col gap-1.5'>
        <h3 className='text-[13.5px] font-medium'>{first?.question}</h3>
        {first?.header ? <p className='text-[13px] text-fg2'>{first.header}</p> : null}
        <Source thread={thread} isChat={isChat} />
      </div>
      <Button size='sm' variant='secondary' onClick={() => onOpen(thread.id)}>
        <Trans>Answer</Trans>
      </Button>
    </article>
  )
}

type WorkerRowProps = { thread: Thread; now: number; onOpen: (threadId: string) => void }

const WorkerRow = ({ thread, now, onOpen }: WorkerRowProps) => {
  const { t } = useLingui()
  const approvals = usePendingApprovals(thread.id)
  const questions = usePendingQuestions(thread.id)
  useDateFormat()

  const pullRequest = latestPullRequest(thread)
  const tag = thread.bot?.role === 'worker' ? sourceTag(thread.bot.source) : 'CH'
  const requester = thread.bot?.role === 'worker' ? thread.bot.requester : null
  const ring = threadRingState(thread, approvals.length + questions.length > 0)
  return (
    <li className='flex h-10 items-center gap-3 border-b border-line text-[13px]'>
      <StatusRing state={ring} className='size-3.5 shrink-0' />
      <button
        type='button'
        onClick={() => onOpen(thread.id)}
        className='min-w-0 flex-1 truncate text-left focus-ring hover:underline'
      >
        {thread.title}
      </button>
      <span className='flex w-40 shrink-0 items-center gap-1.5 truncate text-[12px] text-muted-foreground'>
        <SourceTag tag={tag} />
        {requester === null ? t`You, in chat` : `@${requester}`}
      </span>
      {pullRequest ? (
        <button
          type='button'
          onClick={() => void openUrl(pullRequest.url)}
          className='shrink-0 font-mono text-[11.5px] text-signal hover:underline'
        >
          #{pullRequest.number}
        </button>
      ) : null}
      <span className='w-36 shrink-0 truncate font-mono text-[11.5px] text-muted-foreground'>
        {thread.worktree?.branch ?? t`no worktree`}
      </span>
      <span className='w-10 shrink-0 text-right font-mono text-[11.5px] text-muted-foreground tabular-nums'>
        {timeAgo(lastActivityAt(thread), now)}
      </span>
    </li>
  )
}

const HomeTriggers = ({ bot, now }: { bot: Bot; now: number }) => {
  const nextRuns = useNextRuns(bot)
  const setSection = useBots((state) => state.setSection)
  const openTrigger = useBots((state) => state.openTrigger)
  useDateFormat()

  const handleOpen = (triggerId: string | null) => {
    openTrigger(bot.id, triggerId === null ? null : { kind: 'trigger', id: triggerId })
    setSection(bot.id, 'triggers')
  }

  const shown = [...bot.triggers]
    .sort((a, b) => (nextRuns[a.id] ?? Number.POSITIVE_INFINITY) - (nextRuns[b.id] ?? Number.POSITIVE_INFINITY))
    .slice(0, HOME_TRIGGERS_SHOWN)
  const starters = openStarters(bot)
  return (
    <aside className='flex flex-col gap-2'>
      <h2 className='label'>
        <Trans>Triggers</Trans>
      </h2>
      {shown.length === 0 && starters.length === 0 ? (
        <p className='text-[13px] text-muted-foreground'>
          <Trans>None yet. A trigger starts work on a schedule or a GitHub event.</Trans>
        </p>
      ) : shown.length === 0 ? null : (
        <ul className='flex flex-col border-t border-line'>
          {shown.map((trigger) => {
            const Icon = trigger.when.type === 'schedule' ? ClockIcon : ActivityIcon
            const nextAt = nextRuns[trigger.id]
            const next = nextAt === undefined ? null : formatWhen(nextAt, now)
            const when = triggerWhenLabel(trigger, bot.handle)
            return (
              <li key={trigger.id} className='border-b border-line'>
                <button
                  type='button'
                  onClick={() => handleOpen(trigger.id)}
                  className='flex w-full items-start gap-2.5 py-2.5 text-left focus-ring hover:bg-raise/60'
                >
                  <Icon aria-hidden className='mt-0.5 size-4 shrink-0 text-muted-foreground' />
                  <span className='flex min-w-0 flex-col gap-0.5'>
                    <span className='truncate text-[13px]'>{trigger.name}</span>
                    <span className='truncate text-[12px] text-muted-foreground'>
                      {next === null ? (
                        bot.paused ? (
                          <Trans>{when} · paused with the bot</Trans>
                        ) : trigger.enabled && trigger.when.type === 'github' ? (
                          <Trans>{when} · watching</Trans>
                        ) : (
                          <Trans>{when} · off</Trans>
                        )
                      ) : (
                        <Trans>
                          {when} · next {next}
                        </Trans>
                      )}
                    </span>
                  </span>
                </button>
              </li>
            )
          })}
        </ul>
      )}
      {starters.length > 0 ? (
        <div className='flex flex-col gap-1.5 pb-1'>
          <p className='text-[12px] text-muted-foreground'>
            <Trans>Came with the bot and still off. Ask in its chat to turn one on.</Trans>
          </p>
          <ul className='flex flex-col border-t border-line'>
            {starters.map((starter, index) => (
              <li key={index} className='flex flex-col gap-0.5 border-b border-line py-2'>
                <span className='text-[13px] text-fg2'>{starter.name}</span>
                <span className='text-[12px] text-muted-foreground'>{starterWhenLabel(starter.when)}</span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      <button
        type='button'
        onClick={() => handleOpen(null)}
        className='flex w-fit items-center gap-1 text-[12.5px] text-fg2 underline-offset-2 focus-ring hover:underline'
      >
        <Trans>All triggers</Trans>
        <ArrowRightIcon aria-hidden className='size-3.5' />
      </button>
    </aside>
  )
}
