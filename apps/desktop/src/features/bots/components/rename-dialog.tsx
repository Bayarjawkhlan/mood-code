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

type RenameDialogProps = {
  title: string
  description: string
  value: string
  maxLength: number
  onSave: (value: string) => void
  onClose: () => void
}

export const RenameDialog = ({ title, description, value, maxLength, onSave, onClose }: RenameDialogProps) => {
  const { t } = useLingui()

  const [text, setText] = useState(value)

  const clean = text.replace(/\s+/g, ' ').trim()

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault()
    if (clean === '') return
    if (clean !== value) onSave(clean)
    onClose()
  }

  return (
    <Dialog open onOpenChange={(open) => (open ? null : onClose())}>
      <DialogContent className='sm:max-w-sm'>
        <form onSubmit={handleSubmit} className='flex flex-col gap-4'>
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
            <DialogDescription>{description}</DialogDescription>
          </DialogHeader>
          <Input
            autoFocus
            aria-label={t`Name`}
            value={text}
            maxLength={maxLength}
            autoComplete='off'
            onFocus={(event) => event.target.select()}
            onChange={(event) => setText(event.target.value)}
          />
          <DialogFooter>
            <Button type='button' variant='secondary' onClick={onClose}>
              <Trans>Cancel</Trans>
            </Button>
            <Button type='submit' disabled={clean === ''}>
              <Trans>Rename</Trans>
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
