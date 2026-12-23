import { Trans, useLingui } from '@lingui/react/macro'
import type { ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import { ProjectAvatar } from '@/features/workspace/components/project-avatar'
import { useWorkspace } from '@/features/workspace/store'
import type { ProjectId } from '@/features/workspace/types'
import { ChevronDownIcon } from 'lucide-react'
import { LAND_MODES } from '../constants'
import { useJobDialogs } from '../dialogs'
import { landModeLabel } from '../labels'
import { useJobs } from '../store'
import type { LandMode } from '../types'
import { TextButton } from './detail-part'
import { ProjectSelect } from './project-select'

type LandRulesFormProps = { projectId: ProjectId; onClose: () => void }

// A choice counts at once, like every setting.
export const LandRulesForm = ({ projectId, onClose }: LandRulesFormProps) => {
  const { t } = useLingui()
  const mode = useJobs((state) => state.landModes[projectId] ?? 'ask')
  const setLandMode = useJobs((state) => state.setLandMode)
  const hasCheck = useJobs((state) => state.checks[projectId] !== undefined)
  const project = useWorkspace((state) => state.projects.find((candidate) => candidate.id === projectId) ?? null)
  const setLandAsk = useJobDialogs((state) => state.setLandAsk)
  const setCheckFor = useJobDialogs((state) => state.setCheckFor)

  const about: Record<LandMode, ReactNode> = {
    ask: (
      <Trans>Finished jobs wait for you. The next wave starts once you have merged or closed the ones before it.</Trans>
    ),
    collect: (
      <Trans>
        Jobs that passed go onto one branch for the night, which starts from your branch. They are checked again there,
        and the next wave builds on them. In the morning you read and merge it once.
      </Trans>
    ),
    lowRisk: (
      <Trans>
        Small, passed jobs go into your branch by themselves, on this Mac only. Fixed rules hold back anything that
        touches sign-in, payments, secrets, databases, dependencies, CI, build files or rules for agents.
      </Trans>
    )
  }

  return (
    <>
      <DialogHeader className='shrink-0 border-b border-line px-5 py-3.5'>
        <DialogTitle>
          <Trans>When a job is finished</Trans>
        </DialogTitle>
        <DialogDescription className='text-[12.5px]'>
          <Trans>Nothing is ever pushed by itself, whatever you pick.</Trans>
        </DialogDescription>
      </DialogHeader>
      <div className='flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-5 py-4 text-[13px]'>
        <ProjectSelect
          value={projectId}
          onChange={(next) => setLandAsk({ kind: 'rules', projectId: next })}
          trigger={
            <Button variant='outline' size='sm' className='w-fit max-w-full'>
              <ProjectAvatar project={project} size='sm' />
              <span className='truncate'>{project?.name}</span>
              <ChevronDownIcon data-icon='inline-end' />
            </Button>
          }
        />
        <RadioGroup
          value={mode}
          aria-label={t`When a job is finished`}
          onValueChange={(next) => {
            const picked = LAND_MODES.find((one) => one === next)
            if (picked) setLandMode(projectId, picked)
          }}
          className='gap-0'
        >
          {LAND_MODES.map((one) => (
            <label key={one} className='flex items-start gap-3 border-b border-line py-3 first:pt-0 last:border-b-0'>
              <RadioGroupItem value={one} className='mt-0.5 border-muted-foreground' />
              <span className='flex min-w-0 flex-col gap-0.5'>
                <span className='text-foreground'>{landModeLabel(one)}</span>
                <span className='text-[12px] leading-[17px] text-muted-foreground'>{about[one]}</span>
              </span>
            </label>
          ))}
        </RadioGroup>
        {mode === 'ask' ? null : hasCheck ? (
          <p className='text-[12px] text-muted-foreground'>
            <Trans>
              Only a job that passed both the check and a review goes by itself. Pick a recipe with both, such as
              Standard.
            </Trans>
          </p>
        ) : (
          <p className='flex flex-wrap items-baseline gap-x-2 text-[12px] text-warn'>
            <Trans>This project has no check command, so no job goes by itself.</Trans>
            <TextButton onClick={() => setCheckFor(projectId)}>
              <Trans>Set a command…</Trans>
            </TextButton>
          </p>
        )}
      </div>
      <DialogFooter className='mx-0 mb-0 shrink-0 border-t border-line px-5 py-3'>
        <Button onClick={onClose}>
          <Trans>Done</Trans>
        </Button>
      </DialogFooter>
    </>
  )
}
