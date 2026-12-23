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
import { Textarea } from '@/components/ui/textarea'
import { SKILL_DESCRIPTION_MAX_CHARS } from '../constants'
import { addSkill } from '../setup'
import { SKILLS_MAX, SKILL_NAME, newSkillText } from '../skills'

type NewBotSkillDialogProps = { botId: string; isFull: boolean; onAdded: (skill: string) => void; onClose: () => void }

export const NewBotSkillDialog = ({ botId, isFull, onAdded, onClose }: NewBotSkillDialogProps) => {
  const { t } = useLingui()

  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [isAdding, setIsAdding] = useState(false)

  const isValid = SKILL_NAME.test(name)
  const canAdd = !isFull && isValid && description.trim() !== '' && !isAdding

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault()
    if (!canAdd) return
    setIsAdding(true)
    const isAdded = await addSkill(botId, { name, text: newSkillText(name, description) })
    setIsAdding(false)
    if (!isAdded) return
    onClose()
    onAdded(name)
  }

  return (
    <Dialog open onOpenChange={(open) => (open ? null : onClose())}>
      <DialogContent className='sm:max-w-md'>
        <form onSubmit={(event) => void handleSubmit(event)} className='flex flex-col gap-4'>
          <DialogHeader>
            <DialogTitle>
              <Trans>New skill</Trans>
            </DialogTitle>
            <DialogDescription>
              <Trans>Steps the bot reads when it does this kind of work. Only this bot has it.</Trans>
            </DialogDescription>
          </DialogHeader>
          {isFull ? (
            <p role='alert' className='text-[12.5px] text-warn'>
              <Trans>It already has {SKILLS_MAX} skills, the most a bot can have. Remove one first.</Trans>
            </p>
          ) : null}
          <div className='flex flex-col gap-1.5'>
            <label htmlFor='skill-name' className='text-[13px] text-fg2'>
              <Trans>Name</Trans>
            </label>
            <Input
              id='skill-name'
              autoFocus
              value={name}
              onChange={(event) => setName(event.target.value.toLowerCase())}
              placeholder='release-notes'
              spellCheck={false}
              autoComplete='off'
              className='h-8 font-mono md:text-[13px]'
            />
            {name !== '' && !isValid ? (
              <p className='text-[12px] text-bad'>
                <Trans>Use lowercase letters, digits and hyphens.</Trans>
              </p>
            ) : null}
          </div>
          <div className='flex flex-col gap-1.5'>
            <label htmlFor='skill-description' className='text-[13px] text-fg2'>
              <Trans>When to use it</Trans>
            </label>
            <Textarea
              id='skill-description'
              value={description}
              maxLength={SKILL_DESCRIPTION_MAX_CHARS}
              onChange={(event) => setDescription(event.target.value)}
              placeholder={t`Use when you write the notes for a new release.`}
              className='min-h-16 md:text-[13px]'
            />
          </div>
          <DialogFooter>
            <Button type='button' variant='secondary' onClick={onClose}>
              <Trans>Cancel</Trans>
            </Button>
            <Button type='submit' disabled={!canAdd}>
              <Trans>Add skill</Trans>
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
