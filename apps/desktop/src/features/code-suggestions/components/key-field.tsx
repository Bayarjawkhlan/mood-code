import { Trans, useLingui } from '@lingui/react/macro'
import { useState } from 'react'
import type { FormEvent } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Spinner } from '@/components/ui/spinner'
import { useTranslate } from '@/lib/i18n'
import type { SuggestionProvider } from '@/lib/ipc'
import { CheckIcon } from 'lucide-react'
import { PROVIDERS } from '../constants'
import { addressFor, originFor } from '../setup'
import { useCodeSuggestions } from '../store'
import { removeKey, saveKey } from '../utils'

type KeyFieldProps = { id: string; provider: SuggestionProvider; address: string }

export const KeyField = ({ id, provider, address }: KeyFieldProps) => {
  const { t } = useLingui()
  const translate = useTranslate()
  const saved = useCodeSuggestions((state) => state.keys?.find((key) => key.provider === provider) ?? null)

  // What is typed lives here and nowhere else, and is gone once it is saved.
  const [key, setKey] = useState('')
  const [isReplacing, setReplacing] = useState(false)
  const [isBusy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)

  const origin = originFor(provider, address)
  const canSave = key.trim() !== '' && origin !== null && !isBusy

  const handleSave = async (event: FormEvent) => {
    event.preventDefault()
    if (!canSave) return
    setBusy(true)
    const failure = await saveKey(provider, addressFor(provider, address), key.trim())
    setBusy(false)
    setProblem(failure)
    if (failure !== null) return
    setKey('')
    setReplacing(false)
  }

  const handleRemove = async () => {
    setBusy(true)
    setProblem(await removeKey(provider))
    setBusy(false)
  }

  const handleCancel = () => {
    setKey('')
    setProblem(null)
    setReplacing(false)
  }

  const name = translate(PROVIDERS[provider].name)
  const savedFor = saved && origin !== null && saved.origin !== origin ? saved.origin : null
  return (
    <div className='flex flex-col gap-1.5'>
      <Label id={`${id}-label`} htmlFor={id} className='text-[13px]'>
        {PROVIDERS[provider].key === 'optional' ? <Trans>Key, if it needs one</Trans> : <Trans>Key</Trans>}
      </Label>
      {saved && !isReplacing ? (
        <div className='flex flex-wrap items-center gap-2'>
          <span className='flex items-center gap-1.5 text-[13px] text-muted-foreground'>
            <CheckIcon aria-hidden className='size-3.5' />
            <Trans>Saved</Trans>
          </span>
          <Button
            id={id}
            type='button'
            size='sm'
            variant='outline'
            aria-label={t`Replace the key for ${name}`}
            disabled={isBusy}
            onClick={() => setReplacing(true)}
          >
            <Trans>Replace</Trans>
          </Button>
          <Button
            type='button'
            size='sm'
            variant='ghost'
            aria-label={t`Remove the key for ${name}`}
            disabled={isBusy}
            onClick={() => void handleRemove()}
          >
            <Trans>Remove</Trans>
          </Button>
        </div>
      ) : (
        <form onSubmit={(event) => void handleSave(event)} className='flex flex-wrap items-center gap-2'>
          <Input
            id={id}
            type='password'
            autoFocus={isReplacing}
            autoComplete='off'
            spellCheck={false}
            aria-describedby={problem === null ? undefined : `${id}-problem`}
            aria-invalid={problem !== null}
            value={key}
            onChange={(event) => setKey(event.target.value)}
            className='min-w-40 flex-1 md:text-[13px]'
          />
          <Button type='submit' size='sm' disabled={!canSave}>
            {isBusy ? <Spinner /> : null}
            <Trans>Save</Trans>
          </Button>
          {isReplacing ? (
            <Button type='button' size='sm' variant='ghost' disabled={isBusy} onClick={handleCancel}>
              <Trans>Cancel</Trans>
            </Button>
          ) : null}
        </form>
      )}
      {savedFor === null ? null : (
        <p className='text-xs leading-5 text-pretty text-warn'>
          <Trans>
            This key was saved for {savedFor} and is not sent to another address. Save it again for this one.
          </Trans>
        </p>
      )}
      {origin === null ? (
        <p className='text-xs leading-5 text-muted-foreground'>
          <Trans>Enter the address first. A key is only ever sent to the address it was saved for.</Trans>
        </p>
      ) : null}
      {problem === null ? null : (
        <p id={`${id}-problem`} role='alert' className='text-xs leading-5 wrap-anywhere text-destructive select-text'>
          {problem}
        </p>
      )}
    </div>
  )
}
