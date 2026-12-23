import { Trans } from '@lingui/react/macro'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { approvalVerb } from '@/features/inbox/utils'
import { usePendingApprovals, usePendingQuestions } from '@/features/threads/store'
import type { PendingApproval, PendingQuestion } from '@/features/threads/types'
import { answerApproval } from '@/features/threads/utils'
import type { Thread, UserItem } from '@/features/workspace/types'
import type { ApprovalDecision } from '@/lib/ipc'
import { CircleHelpIcon, ShieldIcon } from 'lucide-react'
import { sourceTag } from '../utils'
import { SourceTag } from './source-tag'

type ThreadRequestsProps = { thread: Thread; isChat: boolean; onOpen: (threadId: string) => void }

export const ThreadRequests = ({ thread, isChat, onOpen }: ThreadRequestsProps) => {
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
    <article className='flex flex-wrap items-start gap-3 rounded-[3px] border border-line bg-panel px-4 py-3'>
      <ShieldIcon aria-hidden className='mt-0.5 size-4 shrink-0 text-warn' />
      <div className='flex min-w-0 flex-1 basis-60 flex-col gap-1.5'>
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
      <div className='ml-auto flex shrink-0 gap-1.5'>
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
