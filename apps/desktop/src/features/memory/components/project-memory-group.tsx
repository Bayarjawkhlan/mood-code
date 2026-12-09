import { Trans, useLingui } from '@lingui/react/macro'
import { useNavigate } from '@tanstack/react-router'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import { SettingsRowFrame } from '@/features/settings/components/settings-card'
import type { Project } from '@/features/workspace/types'
import { BrainIcon } from 'lucide-react'
import { useMemory } from '../store'
import { openProjectMemory } from '../utils'

type ProjectMemoryGroupProps = { project: Project }

export const ProjectMemoryGroup = ({ project }: ProjectMemoryGroupProps) => {
  const navigate = useNavigate()
  const { t } = useLingui()
  const isEnabled = useMemory((state) => state.enabled)
  const isProjectOn = useMemory((state) => !state.disabledProjects.includes(project.id))
  const setProjectEnabled = useMemory((state) => state.setProjectEnabled)

  const handleShowNotes = () => void openProjectMemory(project, navigate)

  const id = `project-memory-${project.id}`
  return (
    <section className='flex flex-col gap-2'>
      <h3 className='px-4 text-xs font-medium text-muted-foreground'>
        <Trans>Memory</Trans>
      </h3>
      <div className='divide-y rounded-lg border bg-card'>
        <SettingsRowFrame
          id={id}
          title={t`Use memory in this project`}
          description={
            isEnabled
              ? t`Threads here get the memory labels and tools, and the curator may save notes about this project.`
              : t`Memory is off for every project in Settings → Memory.`
          }
        >
          <Switch
            id={id}
            aria-describedby={`${id}-description`}
            disabled={!isEnabled}
            checked={isEnabled && isProjectOn}
            onCheckedChange={(checked) => setProjectEnabled(project.id, checked)}
          />
        </SettingsRowFrame>
        <SettingsRowFrame
          id={`${id}-notes`}
          title={t`Project notes`}
          description={t`What the memory vault keeps about this project.`}
        >
          <Button id={`${id}-notes`} variant='outline' size='sm' onClick={handleShowNotes}>
            <BrainIcon data-icon='inline-start' />
            <Trans>Show its memory</Trans>
          </Button>
        </SettingsRowFrame>
      </div>
    </section>
  )
}
