import { useWorkspace } from '@/features/workspace/store'

import { ScriptList } from './script-list'

export const ProjectScriptsSection = ({ projectId }: { projectId: string }) => {
  const project = useWorkspace((state) => state.projects.find((item) => item.id === projectId) ?? null)

  if (!project) return null
  return (
    <div className="flex flex-col gap-0.5 rounded-lg border p-1.5">
      <ScriptList project={project} canRun={false} />
    </div>
  )
}
