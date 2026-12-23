import { Trans, useLingui } from '@lingui/react/macro'
import { useRef } from 'react'
import { Textarea } from '@/components/ui/textarea'
import { useTranslate } from '@/lib/i18n'
import { CI_VARIABLE, VARIABLES } from '../constants'
import type { DraftTrigger } from '../types'

type InstructionsFieldProps = {
  value: string
  triggers: ReadonlyArray<DraftTrigger>
  onChange: (value: string) => void
}

export const InstructionsField = ({ value, triggers, onChange }: InstructionsFieldProps) => {
  const { t } = useLingui()
  const translate = useTranslate()
  const fieldRef = useRef<HTMLTextAreaElement>(null)

  const insert = (name: string) => {
    const field = fieldRef.current
    if (!field) return
    const { selectionStart, selectionEnd } = field
    const text = `{${name}}`
    onChange(`${value.slice(0, selectionStart)}${text}${value.slice(selectionEnd)}`)
    // The new text is in the field only after React has drawn it.
    requestAnimationFrame(() => {
      field.focus()
      field.setSelectionRange(selectionStart + text.length, selectionStart + text.length)
    })
  }

  const isAboutCi = triggers.some(({ when }) => when.type === 'github' && when.event === 'ciFailed')
  const variables = isAboutCi ? [...VARIABLES, CI_VARIABLE] : VARIABLES
  return (
    <div className='flex min-w-0 flex-col gap-1.5'>
      <label htmlFor='schedule-instructions' className='text-[12.5px] text-fg2'>
        <Trans>Instructions</Trans>
      </label>
      <Textarea
        id='schedule-instructions'
        ref={fieldRef}
        value={value}
        placeholder={t`What the agent should do on each run, in Markdown.`}
        spellCheck={false}
        onChange={(event) => onChange(event.target.value)}
        className='max-h-[60vh] min-h-56 min-w-0 font-mono text-xs wrap-anywhere whitespace-pre-wrap'
      />
      <div className='flex flex-wrap items-center gap-1.5'>
        <span className='text-[12px] text-muted-foreground'>
          <Trans>Insert:</Trans>
        </span>
        {variables.map((variable) => (
          <button
            key={variable.id}
            type='button'
            title={translate(variable.label)}
            onClick={() => insert(variable.id)}
            className='rounded-[3px] border border-line px-1.5 py-0.5 font-mono text-[11px] text-fg2 focus-ring hover:bg-raise hover:text-foreground'
          >
            {`{${variable.id}}`}
          </button>
        ))}
      </div>
      <p className='text-[12px] text-muted-foreground'>
        <Trans>
          Text from GitHub, a web call or the check is marked as outside content, so the agent does not take it for your
          instructions.
        </Trans>
      </p>
    </div>
  )
}
