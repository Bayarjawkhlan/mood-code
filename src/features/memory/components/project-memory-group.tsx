import { BrainIcon } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import { SettingsRowFrame } from '@/features/settings/components/settings-card'
import { useSettingsDialog } from '@/features/settings/store'
import type { Project } from '@/features/workspace/types'

import { useMemory } from '../store'
import { projectSlug } from '../utils'

type ProjectMemoryGroupProps = { project: Project }

export const ProjectMemoryGroup = ({ project }: ProjectMemoryGroupProps) => {
  const isEnabled = useMemory((state) => state.enabled)
  const isProjectOn = useMemory((state) => !state.disabledProjects.includes(project.id))
  const setProjectEnabled = useMemory((state) => state.setProjectEnabled)
  const setNoteQuery = useMemory((state) => state.setNoteQuery)
  const openSettings = useSettingsDialog((state) => state.open)

  const handleShowNotes = () => {
    setNoteQuery(`${projectSlug(project.path)}/`)
    openSettings('memory')
  }

  const id = `project-memory-${project.id}`
  return (
    <section className="flex flex-col gap-2">
      <h3 className="px-4 text-xs font-medium text-muted-foreground">Memory</h3>
      <div className="divide-y rounded-lg border bg-card">
        <SettingsRowFrame
          id={id}
          title="Use memory in this project"
          description={
            isEnabled
              ? 'Sessions here get the memory labels and tools, and the curator may save notes about this project.'
              : 'Memory is off for every project in Settings → Memory.'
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
          title="Project notes"
          description="What the memory vault keeps about this project."
        >
          <Button id={`${id}-notes`} variant="outline" size="sm" onClick={handleShowNotes}>
            <BrainIcon data-icon="inline-start" />
            Show its memory
          </Button>
        </SettingsRowFrame>
      </div>
    </section>
  )
}
