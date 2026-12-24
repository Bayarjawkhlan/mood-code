import { Trans } from '@lingui/react/macro'
import { useNavigate } from '@tanstack/react-router'
import { Button } from '@/components/ui/button'
import { useApprovals, useQuestions } from '@/features/threads/store'
import { useWorkspace } from '@/features/workspace/store'
import type { Bot } from '@/lib/ipc'
import { ClockIcon } from 'lucide-react'
import { useBots } from '../store'
import { showChatOfThread, triggerWhenLabel } from '../utils'
import { ThreadRequests } from './thread-requests'

// Answers the bot waits for. The board below keeps the work that needs the owner for another reason.
export const HomeRequests = ({ bot }: { bot: Bot }) => {
  const navigate = useNavigate()

  const threads = useWorkspace((state) => state.threads)
  const approvals = useApprovals((state) => state.byThread)
  const questions = useQuestions((state) => state.byThread)
  const openTrigger = useBots((state) => state.openTrigger)
  const setSection = useBots((state) => state.setSection)

  const handleOpen = (threadId: string) => {
    if (showChatOfThread(threadId) === null) void navigate({ to: '/threads/$threadId', params: { threadId } })
  }

  const handleReview = (triggerId: string) => {
    openTrigger(bot.id, { kind: 'trigger', id: triggerId })
    setSection(bot.id, 'triggers')
  }

  const asking = threads.filter(
    (thread) =>
      thread.bot?.botId === bot.id && (approvals[thread.id]?.length ?? 0) + (questions[thread.id]?.length ?? 0) > 0
  )
  const proposed = bot.triggers.flatMap((trigger) => (trigger.proposal ? [{ trigger, by: trigger.proposal.by }] : []))
  if (asking.length === 0 && proposed.length === 0) return null
  return (
    <section className='flex flex-col gap-2'>
      <h2 className='label'>
        <Trans>Waiting for your answer</Trans>
      </h2>
      {asking.map((thread) => (
        <ThreadRequests key={thread.id} thread={thread} isChat={thread.bot?.role === 'chat'} onOpen={handleOpen} />
      ))}
      {proposed.map(({ trigger, by }) => {
        const name = trigger.name
        return (
          <article
            key={trigger.id}
            className='flex items-start gap-3 rounded-[3px] border border-line bg-panel px-4 py-3'
          >
            <ClockIcon aria-hidden className='mt-0.5 size-4 shrink-0 text-warn' />
            <div className='flex min-w-0 flex-1 flex-col gap-1'>
              <h3 className='text-[13.5px] font-medium'>
                <Trans>
                  {by} asked for the trigger “{name}”
                </Trans>
              </h3>
              <p className='text-[12.5px] text-muted-foreground'>{triggerWhenLabel(trigger, bot.handle)}</p>
            </div>
            <Button size='sm' variant='secondary' onClick={() => handleReview(trigger.id)}>
              <Trans>Review</Trans>
            </Button>
          </article>
        )
      })}
      {asking.length > 0 ? (
        <p className='text-[12px] text-muted-foreground'>
          <Trans>Approvals and questions are in your Inbox and on your phone too.</Trans>
        </p>
      ) : null}
    </section>
  )
}
