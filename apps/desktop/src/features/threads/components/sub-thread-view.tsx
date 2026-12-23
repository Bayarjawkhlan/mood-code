import { Trans } from '@lingui/react/macro'
import { useRef } from 'react'
import { Link } from '@tanstack/react-router'
import { useWorkspace } from '@/features/workspace/store'
import { FindChatContext } from '../reveal'
import { stopTurn } from '../utils'
import { ChatTranscript } from './chat-transcript'
import { RequestPanel } from './request-panel'
import { SubThreadStatusBadge } from './sub-thread-status'
import { ThreadFind } from './thread-find'
import { ThreadHeader } from './thread-header'

type SubThreadViewProps = { threadId: string; subThreadId: string }

export const SubThreadView = ({ threadId, subThreadId }: SubThreadViewProps) => {
  const thread = useWorkspace((state) => state.threads.find((item) => item.id === threadId))

  const scrollRef = useRef<HTMLDivElement>(null)

  const subThread = thread?.subThreads.find((sub) => sub.id === subThreadId)
  if (!thread || !subThread) {
    return (
      <div className='flex h-full flex-col items-center justify-center gap-2 text-sm text-muted-foreground'>
        {thread ? <Trans>This sub-thread is gone.</Trans> : <Trans>Thread not found.</Trans>}
        {thread ? (
          <Link to='/threads/$threadId' params={{ threadId }} className='underline'>
            <Trans>Back to the chat</Trans>
          </Link>
        ) : null}
      </div>
    )
  }

  const chatId = `${thread.id}/${subThread.id}`
  return (
    <div className='flex h-full flex-col'>
      <ThreadHeader threadId={thread.id} subThreads={thread.subThreads} subThreadId={subThread.id} />
      <div data-find-chat={chatId} className='@container relative min-h-0 flex-1'>
        <div ref={scrollRef} className='h-full overflow-y-auto'>
          <div className='mx-auto flex max-w-(--chat-width) flex-col gap-3 px-4 pt-2 pb-6'>
            <div className='flex flex-col gap-1 border-b pb-3'>
              <div className='flex items-center gap-2 text-sm font-medium'>
                {subThread.kind === 'side' ? <Trans>Side question</Trans> : subThread.title}
                <SubThreadStatusBadge status={subThread.status} />
              </div>
              {subThread.description ? (
                <p className='text-xs whitespace-pre-wrap text-muted-foreground select-text'>{subThread.description}</p>
              ) : null}
            </div>
            <FindChatContext value={chatId}>
              <ChatTranscript
                threadId={thread.id}
                items={subThread.items}
                subThreads={thread.subThreads}
                isRunning={subThread.status === 'running'}
                canRewindChat={false}
              />
            </FindChatContext>
            {subThread.items.length === 0 ? (
              <p className='text-xs text-muted-foreground'>
                {subThread.status === 'running' ? (
                  <Trans>Waiting for the first message…</Trans>
                ) : (
                  <Trans>No messages were reported.</Trans>
                )}
              </p>
            ) : null}
          </div>
        </div>
        <ThreadFind
          chatId={chatId}
          threadId={thread.id}
          items={subThread.items}
          subThreads={thread.subThreads}
          scrollRef={scrollRef}
          hasRail={false}
        />
      </div>
      <div className='mx-auto w-full max-w-(--chat-width) shrink-0 px-4 pb-4'>
        <RequestPanel
          threadId={thread.id}
          isRunning={thread.turnStartedAt !== null}
          onStop={() => stopTurn(thread.id)}
        />
      </div>
    </div>
  )
}
