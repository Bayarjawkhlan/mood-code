import { Trans } from '@lingui/react/macro'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle
} from '@/components/ui/alert-dialog'
import { useTranslate } from '@/lib/i18n'
import type { Skill } from '@/lib/ipc'
import { AGENT_LABELS } from '../constants'
import { shortPath } from '../filter'
import { deleteSkill } from '../utils'

type DeleteSkillDialogProps = {
  skill: Skill
  home: string
  open: boolean
  onOpenChange: (open: boolean) => void
}

export const DeleteSkillDialog = ({ skill, home, open, onOpenChange }: DeleteSkillDialogProps) => {
  const translate = useTranslate()

  const { name } = skill
  const agents = skill.agents.map((agent) => translate(AGENT_LABELS[agent])).join(', ')
  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent className='data-[size=default]:sm:max-w-lg'>
        <AlertDialogHeader>
          <AlertDialogTitle>
            <Trans>Delete {name}?</Trans>
          </AlertDialogTitle>
          <AlertDialogDescription>
            <Trans>These move to the Trash. Agents that lose the skill: {agents}.</Trans>
          </AlertDialogDescription>
        </AlertDialogHeader>
        <ul className='flex max-h-48 flex-col gap-1 overflow-y-auto rounded-md border bg-muted/40 px-3 py-2'>
          {[skill.dir, ...skill.links].map((path) => (
            <li key={path} className='font-mono text-xs break-all select-text'>
              {shortPath(path, home)}
            </li>
          ))}
        </ul>
        <AlertDialogFooter>
          <AlertDialogCancel>
            <Trans>Cancel</Trans>
          </AlertDialogCancel>
          <AlertDialogAction variant='destructive' onClick={() => void deleteSkill(skill)}>
            <Trans>Move to Trash</Trans>
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
