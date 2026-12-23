import { Trans, useLingui } from '@lingui/react/macro'
import { useShallow } from 'zustand/react/shallow'
import { useState } from 'react'
import { StatusRing } from '@/components/status-ring'
import type { RingState } from '@/components/status-ring'
import { Button } from '@/components/ui/button'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { useProviders } from '@/features/models/store'
import { providerLabel } from '@/features/models/utils'
import { AgentLogo } from '@/features/threads/components/agent-logo'
import { accountLabel } from '@/features/threads/fallback'
import { useApprovals, useQuestions } from '@/features/threads/store'
import type { PendingApproval, PendingQuestion } from '@/features/threads/types'
import { answerApproval, answerQuestion, openThreadById, threadChoice } from '@/features/threads/utils'
import { ProjectAvatar } from '@/features/workspace/components/project-avatar'
import { useWorkspace } from '@/features/workspace/store'
import type { ThreadQuestionItem } from '@/features/workspace/types'
import { formatDuration } from '@/features/workspace/utils'
import { useNow } from '@/hooks/use-now'
import { cn } from '@/lib/utils'
import { ChevronRightIcon } from 'lucide-react'
import { dockCounts, dockRows, elapsedOf } from '../dock'
import type { DockGroup, DockRow } from '../dock'
import { countLabel, stateLabel } from '../labels'
import { withDescendants } from '../lifecycle'
import { useAutoClose } from '../store'
import { answerThreadQuestion, keepSubThreadOpen, stopSubThread } from '../utils'
import { isActive, isBusy } from '../views'
import { AnswerField } from './answer-field'
import { TimeLeft, UnmergedFlag } from './auto-close'

const TICK_MS = 1000

const RINGS: Record<DockGroup, RingState> = {
  needsAnswer: 'needsYou',
  working: 'working',
  waiting: 'idle',
  blocked: 'failed',
  failed: 'failed',
  stopped: 'idle',
  completed: 'read'
}

type SubThreadDockProps = { threadId: string }

export const SubThreadDock = ({ threadId }: SubThreadDockProps) => {
  const { t } = useLingui()

  const threads = useWorkspace(useShallow((state) => withDescendants(state.threads, threadId)))
  const approvals = useApprovals((state) => state.byThread)
  const questions = useQuestions((state) => state.byThread)
  const [toggled, setToggled] = useState<boolean | null>(null)
  const isWorking = threads.some((thread) => thread.id !== threadId && isBusy(thread))
  const now = useNow(isWorking ? TICK_MS : undefined)

  const rows = dockRows(
    threads,
    threadId,
    (id) => {
      const [input] = questions[id] ?? []
      return {
        approval: approvals[id]?.[0],
        input: input ? (input.questions[0]?.question ?? '') : undefined
      }
    },
    now
  )
  if (rows.length === 0) return null

  const counts = dockCounts(rows)
  const isOpen = toggled ?? counts[0]?.group === 'needsAnswer'
  const parent = threads.find((thread) => thread.id === threadId)
  const isBot = parent?.bot !== undefined
  const summary = counts.map(({ group, count }) => countLabel(group, count)).join(', ')
  return (
    <Collapsible open={isOpen} onOpenChange={setToggled} className='mb-2 rounded border border-line text-[13px]'>
      <CollapsibleTrigger
        aria-label={isBot ? t`Workers: ${summary}` : t`Sub-threads: ${summary}`}
        className='flex h-8 w-full min-w-0 items-center gap-2 rounded px-2.5 text-left focus-ring hover:bg-raise/60'
      >
        <ChevronRightIcon
          aria-hidden
          className={cn('size-3.5 shrink-0 text-muted-foreground transition-transform', isOpen && 'rotate-90')}
        />
        <span className='shrink-0 label'>{isBot ? <Trans>Workers</Trans> : <Trans>Sub-threads</Trans>}</span>
        <span className='flex min-w-0 flex-1 items-center gap-3 overflow-hidden'>
          {counts.map(({ group, count }) => (
            <span
              key={group}
              className={cn(
                'flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground',
                group === 'needsAnswer' && 'font-medium text-foreground'
              )}
            >
              <StatusRing state={RINGS[group]} className='size-3' />
              {countLabel(group, count)}
            </span>
          ))}
        </span>
      </CollapsibleTrigger>
      <CollapsibleContent>
        <ul className='max-h-80 divide-y divide-line overflow-y-auto border-t border-line'>
          {rows.map((row) => (
            <SubThreadRow
              key={row.thread.id}
              parentId={threadId}
              row={row}
              now={now}
              approval={approvals[row.thread.id]?.[0]}
              input={questions[row.thread.id]?.[0]}
              question={parent?.items.find(
                (item): item is ThreadQuestionItem =>
                  item.kind === 'threadQuestion' && row.state.kind === 'asked' && item.id === row.state.questionId
              )}
            />
          ))}
        </ul>
      </CollapsibleContent>
    </Collapsible>
  )
}

type SubThreadRowProps = {
  parentId: string
  row: DockRow
  now: number
  approval: PendingApproval | undefined
  input: PendingQuestion | undefined
  question: ThreadQuestionItem | undefined
}

const SubThreadRow = ({ parentId, row, now, approval, input, question }: SubThreadRowProps) => {
  const { t } = useLingui()

  const { thread, state, group } = row
  const instance = useProviders((store) =>
    store.instances.find((candidate) => candidate.id === threadChoice(thread).instanceId)
  )
  const closesAt = useAutoClose((store) => store.closesAt[thread.id])
  const asked = useWorkspace((store) => store.projects.find((project) => project.id === thread.asks?.projectId))

  const account = instance
    ? accountLabel(instance.displayName, providerLabel(instance.kind))
    : providerLabel(thread.agent)
  const elapsed = elapsedOf(thread, now)
  const { title } = thread
  return (
    <li aria-label={title} className='flex flex-col gap-2 px-2.5 py-2'>
      <div className='flex min-w-0 items-center gap-2'>
        <StatusRing state={RINGS[group]} />
        {asked ? <ProjectAvatar project={asked} /> : <AgentLogo agent={thread.agent} icon={instance?.icon} />}
        <span className='flex min-w-0 flex-1 flex-col'>
          <span className='flex min-w-0 items-center gap-1.5'>
            <span className='truncate font-medium'>{title}</span>
            <UnmergedFlag files={thread.parent?.unmerged} />
          </span>
          <span className='truncate text-xs text-muted-foreground'>
            {asked ? `${asked.name} · ` : null}
            {stateLabel(state)} · {account}
          </span>
        </span>
        <span className='shrink-0 font-mono text-[11px] text-muted-foreground tabular-nums'>
          {closesAt === undefined ? (
            elapsed === null ? null : (
              formatDuration(elapsed)
            )
          ) : (
            <Trans>
              Closes in <TimeLeft closesAt={closesAt} />
            </Trans>
          )}
        </span>
        <span className='flex shrink-0 items-center'>
          {closesAt === undefined ? null : (
            <Button variant='ghost' size='xs' onClick={() => keepSubThreadOpen(thread.id)}>
              <Trans>Keep open</Trans>
            </Button>
          )}
          {isActive(thread) ? (
            <Button variant='ghost' size='xs' aria-label={t`Stop ${title}`} onClick={() => stopSubThread(thread.id)}>
              <Trans>Stop</Trans>
            </Button>
          ) : null}
          <Button variant='ghost' size='xs' aria-label={t`Open ${title}`} onClick={() => openThreadById(thread.id)}>
            <Trans>Open</Trans>
          </Button>
        </span>
      </div>
      {approval ? (
        <ApprovalAnswer key={approval.requestId} threadId={thread.id} approval={approval} />
      ) : input ? (
        <InputAnswer key={input.requestId} threadId={thread.id} input={input} />
      ) : question ? (
        <div key={question.id} className='flex flex-col gap-1.5 pl-6'>
          <p className='max-h-32 overflow-y-auto whitespace-pre-wrap select-text'>{question.question}</p>
          <AnswerField
            question={question.question}
            options={question.options}
            onAnswer={(text) => answerThreadQuestion(parentId, question.id, text)}
          />
        </div>
      ) : null}
    </li>
  )
}

type ApprovalAnswerProps = { threadId: string; approval: PendingApproval }

const ApprovalAnswer = ({ threadId, approval }: ApprovalAnswerProps) => {
  const [isAnswered, setAnswered] = useState(false)

  const answer = (decision: 'once' | 'deny') => {
    setAnswered(true)
    void answerApproval(threadId, approval.requestId, decision)
  }

  return (
    <div className='flex flex-col gap-1.5 pl-6'>
      {approval.detail === '' ? null : (
        <pre className='max-h-32 overflow-auto rounded-[3px] bg-raise px-2 py-1.5 font-mono text-[11px] whitespace-pre-wrap select-text'>
          {approval.detail}
        </pre>
      )}
      <div className='flex items-center gap-1.5'>
        <Button size='xs' disabled={isAnswered} onClick={() => answer('once')}>
          <Trans>Approve once</Trans>
        </Button>
        <Button size='xs' variant='secondary' disabled={isAnswered} onClick={() => answer('deny')}>
          <Trans>Deny</Trans>
        </Button>
      </div>
    </div>
  )
}

type InputAnswerProps = { threadId: string; input: PendingQuestion }

const InputAnswer = ({ threadId, input }: InputAnswerProps) => {
  const [question, ...more] = input.questions

  if (!question) return null
  if (more.length > 0 || question.multiSelect) {
    return (
      <p className='pl-6 text-xs text-muted-foreground'>
        <Trans>It has several questions. Open it to answer them.</Trans>
      </p>
    )
  }
  return (
    <div className='flex flex-col gap-1.5 pl-6'>
      <p className='max-h-32 overflow-y-auto whitespace-pre-wrap select-text'>{question.question}</p>
      <AnswerField
        question={question.question}
        options={question.options.map((option) => option.label)}
        onAnswer={(text) => void answerQuestion(threadId, input.requestId, [text])}
      />
    </div>
  )
}
