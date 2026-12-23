import { Trans, useLingui } from '@lingui/react/macro'
import { useState } from 'react'
import type { FormEvent } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'

type AnswerFieldProps = { question: string; options: ReadonlyArray<string>; onAnswer: (text: string) => void }

export const AnswerField = ({ question, options, onAnswer }: AnswerFieldProps) => {
  const { t } = useLingui()

  const [text, setText] = useState('')
  const [isSent, setSent] = useState(false)

  const send = (answer: string) => {
    if (isSent || answer.trim() === '') return
    setSent(true)
    onAnswer(answer.trim())
  }

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault()
    send(text)
  }

  return (
    <form onSubmit={handleSubmit} className='flex flex-col gap-1.5'>
      {options.length > 0 ? (
        <div role='group' aria-label={question} className='flex flex-wrap gap-1.5'>
          {options.map((option) => (
            <Button
              key={option}
              type='button'
              variant='outline'
              size='xs'
              disabled={isSent}
              onClick={() => send(option)}
              className='h-auto min-h-6 max-w-full text-left whitespace-normal'
            >
              {option}
            </Button>
          ))}
        </div>
      ) : null}
      <div className='flex items-center gap-1.5'>
        <Input
          aria-label={t`Your answer`}
          placeholder={options.length > 0 ? t`Or type your own answer` : t`Type your answer`}
          value={text}
          disabled={isSent}
          onChange={(event) => setText(event.target.value)}
          className='h-7 min-w-0 flex-1 md:text-[13px]'
        />
        <Button type='submit' size='xs' disabled={isSent || text.trim() === ''}>
          <Trans>Answer</Trans>
        </Button>
      </div>
    </form>
  )
}
