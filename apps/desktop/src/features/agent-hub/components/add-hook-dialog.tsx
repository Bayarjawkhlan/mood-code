import { Trans, useLingui } from '@lingui/react/macro'
import { useState } from 'react'
import type { FormEvent } from 'react'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { useTranslate } from '@/lib/i18n'
import { EVENT_MEANINGS } from '../constants'
import { addHook } from '../hooks-form'
import type { FormFormat } from '../hooks-form'
import { useHub } from '../store'

type AddHookDialogProps = { format: FormFormat; events: ReadonlyArray<string>; onClose: () => void }

const DEFAULT_TIMEOUT = 10

export const AddHookDialog = ({ format, events, onClose }: AddHookDialogProps) => {
  const { t } = useLingui()
  const translate = useTranslate()
  const replaceDraft = useHub((state) => state.replaceDraft)

  const [event, setEvent] = useState(events[0] ?? '')
  const [command, setCommand] = useState('')
  const [timeout, setTimeoutText] = useState(String(DEFAULT_TIMEOUT))

  const handleSubmit = (submit: FormEvent) => {
    submit.preventDefault()
    if (command.trim() === '' || event === '') return
    const seconds = Number.parseInt(timeout, 10)
    const { draft } = useHub.getState()
    replaceDraft(addHook(draft, format, event, command.trim(), Number.isFinite(seconds) ? seconds : null))
    onClose()
  }

  return (
    <Dialog open onOpenChange={(isOpen) => (isOpen ? null : onClose())}>
      <DialogContent className='sm:max-w-lg'>
        <form onSubmit={handleSubmit} className='flex flex-col gap-4'>
          <DialogHeader>
            <DialogTitle>
              <Trans>Add hook</Trans>
            </DialogTitle>
            <DialogDescription>
              <Trans>The hook is added to this file. Save to write it.</Trans>
            </DialogDescription>
          </DialogHeader>
          <Select value={event} onValueChange={setEvent}>
            <SelectTrigger aria-label={t`Event`} className='w-full font-mono'>
              <SelectValue />
            </SelectTrigger>
            <SelectContent position='popper' className='max-h-80'>
              {events.map((name) => {
                const meaning = EVENT_MEANINGS[name]
                return (
                  <SelectItem key={name} value={name}>
                    <span className='font-mono'>{name}</span>
                    {meaning ? <span className='text-muted-foreground'>{translate(meaning)}</span> : null}
                  </SelectItem>
                )
              })}
            </SelectContent>
          </Select>
          <Input
            autoFocus
            value={command}
            onChange={(change) => setCommand(change.target.value)}
            placeholder={t`Command, for example ~/.agents/hooks/notify.sh`}
            aria-label={t`Command`}
            spellCheck={false}
            autoComplete='off'
            className='font-mono'
          />
          <label className='flex items-center gap-3 text-[12.5px] text-fg2'>
            <Trans>Timeout in seconds</Trans>
            <Input
              value={timeout}
              onChange={(change) => setTimeoutText(change.target.value.replace(/\D/g, ''))}
              inputMode='numeric'
              className='h-7 w-20 font-mono'
            />
          </label>
          <DialogFooter>
            <Button type='button' variant='secondary' onClick={onClose}>
              <Trans>Cancel</Trans>
            </Button>
            <Button type='submit' disabled={command.trim() === '' || event === ''}>
              <Trans>Add hook</Trans>
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
