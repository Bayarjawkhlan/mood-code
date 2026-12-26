import { Trans } from '@lingui/react/macro'
import { openUrl } from '@tauri-apps/plugin-opener'
import { useId, useState } from 'react'
import type { FormEvent } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Spinner } from '@/components/ui/spinner'
import { useTranslate } from '@/lib/i18n'
import type { ConnectionService } from '@/lib/ipc'
import { ExternalLinkIcon } from 'lucide-react'
import { SERVICES } from '../constants'
import { connect } from '../utils'
import { SlackSteps } from './slack-steps'

type KeyFormProps = { service: ConnectionService; onDone: () => void; onCancel: () => void }

// What is typed lives here and nowhere else, so it is gone with the form.
export const KeyForm = ({ service, onDone, onCancel }: KeyFormProps) => {
  const translate = useTranslate()
  const id = useId()

  const [keys, setKeys] = useState<Record<string, string>>({})
  const [isChecking, setChecking] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)

  const { fields, help, keyPage } = SERVICES[service]
  const isComplete = fields.every((field) => (keys[field.id] ?? '').trim() !== '')

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault()
    if (!isComplete || isChecking) return
    setChecking(true)
    const failure = await connect(service, keys)
    setChecking(false)
    setProblem(failure)
    if (failure !== null) return
    setKeys({})
    onDone()
  }

  return (
    <form
      onSubmit={(event) => void handleSubmit(event)}
      className='flex max-w-xl flex-col gap-3 rounded-sm border border-line p-3'
    >
      {service === 'slack' ? <SlackSteps /> : null}
      <p id={`${id}-help`} className='text-xs leading-5 text-pretty text-muted-foreground'>
        {translate(help)}
      </p>
      {fields.map((field, index) => (
        <div key={field.id} className='flex flex-col gap-1.5'>
          <Label htmlFor={`${id}-${field.id}`} className='text-[13px]'>
            {translate(field.label)}
          </Label>
          <Input
            id={`${id}-${field.id}`}
            type='password'
            autoFocus={index === 0 && service !== 'slack'}
            placeholder={field.placeholder}
            autoComplete='off'
            spellCheck={false}
            aria-describedby={problem === null ? `${id}-help` : `${id}-problem`}
            aria-invalid={problem !== null}
            value={keys[field.id] ?? ''}
            onChange={(event) => setKeys({ ...keys, [field.id]: event.target.value })}
            className='text-[13px]'
          />
        </div>
      ))}
      {problem === null ? null : (
        <p id={`${id}-problem`} role='alert' className='text-xs leading-5 wrap-anywhere text-destructive select-text'>
          {problem}
        </p>
      )}
      <div className='flex flex-wrap items-center gap-2'>
        <Button type='submit' size='sm' disabled={!isComplete || isChecking}>
          {isChecking ? <Spinner /> : null}
          <Trans>Connect</Trans>
        </Button>
        <Button type='button' size='sm' variant='ghost' disabled={isChecking} onClick={onCancel}>
          <Trans>Cancel</Trans>
        </Button>
        {service === 'slack' ? null : (
          <Button type='button' size='sm' variant='ghost' className='ml-auto' onClick={() => void openUrl(keyPage.url)}>
            <ExternalLinkIcon data-icon='inline-start' />
            {translate(keyPage.label)}
          </Button>
        )}
      </div>
    </form>
  )
}
