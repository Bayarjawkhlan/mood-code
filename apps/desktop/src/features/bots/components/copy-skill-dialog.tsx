import { Trans, useLingui } from '@lingui/react/macro'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Spinner } from '@/components/ui/spinner'
import { useSkills } from '@/features/skills/store'
import { loadSkills, sourceName } from '@/features/skills/utils'
import { ipc } from '@/lib/ipc'
import type { Skill } from '@/lib/ipc'
import { addSkill } from '../setup'
import { SKILLS_MAX, botSkillName } from '../skills'

type CopySkillDialogProps = {
  botId: string
  taken: ReadonlyArray<string>
  onAdded: (skill: string) => void
  onClose: () => void
}

export const CopySkillDialog = ({ botId, taken, onAdded, onClose }: CopySkillDialogProps) => {
  const { t } = useLingui()

  const skills = useSkills((state) => state.scan?.skills ?? null)

  const [query, setQuery] = useState('')
  const [copyingId, setCopyingId] = useState<string | null>(null)

  useEffect(() => {
    void loadSkills()
  }, [])

  const handleCopy = async (skill: Skill) => {
    setCopyingId(skill.id)
    try {
      const [{ text }, files] = await Promise.all([ipc.hubRead(skill.file), ipc.hubSkillFiles(skill.dir)])
      const name = botSkillName(skill.name)
      if (!(await addSkill(botId, { name, text }))) return
      if (files.some((file) => file !== 'SKILL.md')) {
        const shown = skill.name
        toast.warning(t`${shown} was copied without its other files`, {
          description: t`A bot’s skill is one SKILL.md. Check that its steps do not need the scripts or notes beside it.`
        })
      }
      onClose()
      onAdded(name)
    } catch (error) {
      toast.error(t`Could not read the skill`, { description: error instanceof Error ? error.message : String(error) })
    } finally {
      setCopyingId(null)
    }
  }

  const isFull = taken.length >= SKILLS_MAX
  const wanted = query.trim().toLowerCase()
  const shown = (skills ?? []).filter((skill) => `${skill.name} ${skill.description}`.toLowerCase().includes(wanted))
  return (
    <Dialog open onOpenChange={(open) => (open ? null : onClose())}>
      <DialogContent className='flex h-[min(560px,calc(100dvh-2rem))] flex-col gap-3 sm:max-w-xl'>
        <DialogHeader>
          <DialogTitle>
            <Trans>Copy from Agent Hub</Trans>
          </DialogTitle>
          <DialogDescription>
            <Trans>The bot gets its own copy, so later changes to one do not reach the other.</Trans>
          </DialogDescription>
        </DialogHeader>
        {isFull ? (
          <p role='alert' className='text-[12.5px] text-warn'>
            <Trans>It already has {SKILLS_MAX} skills, the most a bot can have. Remove one first.</Trans>
          </p>
        ) : null}
        <Input
          autoFocus
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder={t`Search skills`}
          aria-label={t`Search skills`}
          spellCheck={false}
          autoComplete='off'
          className='h-8 shrink-0 md:text-[13px]'
        />
        {skills === null ? (
          <Spinner className='m-auto' />
        ) : (
          <ul className='min-h-0 flex-1 overflow-y-auto border-t border-line'>
            {shown.map((skill) => {
              const isTaken = taken.includes(botSkillName(skill.name))
              const name = skill.name
              return (
                <li key={skill.id} className='flex items-start gap-3 border-b border-line py-2'>
                  <div className='flex min-w-0 flex-1 flex-col'>
                    <span className='flex items-baseline gap-2'>
                      <span className='truncate font-mono text-[12.5px]'>{name}</span>
                      <span className='shrink-0 text-[11.5px] text-muted-foreground'>{sourceName(skill.source)}</span>
                    </span>
                    <span className='line-clamp-2 text-[12px] text-muted-foreground'>{skill.description}</span>
                  </div>
                  <Button
                    size='sm'
                    variant='secondary'
                    aria-label={isTaken ? t`${name} is already one of its skills` : t`Copy ${name}`}
                    disabled={isFull || isTaken || copyingId !== null}
                    onClick={() => void handleCopy(skill)}
                  >
                    {isTaken ? <Trans>Has it</Trans> : <Trans>Copy</Trans>}
                  </Button>
                </li>
              )
            })}
            {shown.length === 0 ? (
              <li className='py-6 text-center text-[13px] text-muted-foreground'>
                {skills.length === 0 ? (
                  <Trans>Your agents have no skills yet.</Trans>
                ) : (
                  <Trans>No skill matches your search.</Trans>
                )}
              </li>
            ) : null}
          </ul>
        )}
      </DialogContent>
    </Dialog>
  )
}
