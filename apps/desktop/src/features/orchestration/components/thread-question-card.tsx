import { Trans } from '@lingui/react/macro'
import { Button } from '@/components/ui/button'
import { useIsWorker } from '@/features/bots/utils'
import { openThreadById } from '@/features/threads/utils'
import type { ThreadQuestionItem } from '@/features/workspace/types'
import { MessageCircleQuestionMarkIcon } from 'lucide-react'
import { answerThreadQuestion } from '../utils'
import { AnswerField } from './answer-field'

type ThreadQuestionCardProps = { threadId: string; item: ThreadQuestionItem }

export const ThreadQuestionCard = ({ threadId, item }: ThreadQuestionCardProps) => {
  const isWorker = useIsWorker(item.threadId)
  const { title, answer, question } = item

  return (
    <div className='rounded border border-line text-[13px]'>
      <div className='flex items-center gap-1.5 border-b border-line px-2.5 py-1.5 text-xs text-muted-foreground'>
        <MessageCircleQuestionMarkIcon aria-hidden className='size-3.5 shrink-0' />
        <span title={title} className='min-w-0 flex-1 truncate'>
          {isWorker ? <Trans>Worker “{title}” asks</Trans> : <Trans>Sub-thread “{title}” asks</Trans>}
        </span>
        <Button variant='ghost' size='xs' onClick={() => openThreadById(item.threadId)}>
          <Trans>Open</Trans>
        </Button>
      </div>
      <div className='flex flex-col gap-2 px-2.5 py-2'>
        <p className='whitespace-pre-wrap select-text'>{question}</p>
        {answer ? (
          <p className='whitespace-pre-wrap text-muted-foreground select-text'>
            <span className='font-medium'>
              {answer.by === 'user' ? <Trans>You answered:</Trans> : <Trans>The agent answered:</Trans>}
            </span>{' '}
            {answer.text}
          </p>
        ) : item.closed ? (
          <p className='text-muted-foreground'>
            <Trans>It stopped before anyone answered.</Trans>
          </p>
        ) : (
          <AnswerField
            question={question}
            options={item.options}
            onAnswer={(text) => answerThreadQuestion(threadId, item.id, text)}
          />
        )}
      </div>
    </div>
  )
}
