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
import { SKILL_TEMPLATE_HINT } from '../constants'
import { useHub } from '../store'
import { createSkill } from '../utils'

const SKILL_NAME = /^[a-z0-9][a-z0-9-]{0,63}$/

export const NewSkillDialog = () => {
  const { t } = useLingui()
  const isOpen = useHub((state) => state.isNewSkillOpen)
  const setOpen = useHub((state) => state.setNewSkillOpen)

  const [name, setName] = useState('')
  const [isCreating, setIsCreating] = useState(false)

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault()
    if (!SKILL_NAME.test(name)) return
    setIsCreating(true)
    const isCreated = await createSkill(name)
    setIsCreating(false)
    if (!isCreated) return
    setName('')
    setOpen(false)
  }

  const isValid = SKILL_NAME.test(name)
  return (
    <Dialog open={isOpen} onOpenChange={setOpen}>
      <DialogContent className='sm:max-w-md'>
        <form onSubmit={(event) => void handleSubmit(event)} className='flex flex-col gap-4'>
          <DialogHeader>
            <DialogTitle>
              <Trans>New skill</Trans>
            </DialogTitle>
            <DialogDescription>
              <Trans>
                It is created in ~/.agents/skills and linked into every agent that keeps its own skills folder.
              </Trans>
            </DialogDescription>
          </DialogHeader>
          <Input
            autoFocus
            value={name}
            onChange={(event) => setName(event.target.value.toLowerCase())}
            placeholder={SKILL_TEMPLATE_HINT}
            aria-label={t`Skill name`}
            spellCheck={false}
            autoComplete='off'
            className='font-mono'
          />
          {name !== '' && !isValid ? (
            <p className='text-[12px] text-bad'>
              <Trans>Use lowercase letters, digits and hyphens.</Trans>
            </p>
          ) : null}
          <DialogFooter>
            <Button type='button' variant='secondary' onClick={() => setOpen(false)}>
              <Trans>Cancel</Trans>
            </Button>
            <Button type='submit' disabled={!isValid || isCreating}>
              <Trans>Create skill</Trans>
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
