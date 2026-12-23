import { Trans, useLingui } from '@lingui/react/macro'
import { useShallow } from 'zustand/react/shallow'
import { memo, useMemo } from 'react'
import { StatusRing } from '@/components/status-ring'
import { useEnvironments } from '@/features/environments/store'
import { withEnvironment } from '@/features/environments/utils'
import { waitingProjects } from '@/features/inbox/sections'
import { useSettingsPage } from '@/features/settings/store'
import { IconTooltip } from '@/features/shortcuts/components/icon-button'
import { useApprovals, useQuestions } from '@/features/threads/store'
import { ProjectAvatar } from '@/features/workspace/components/project-avatar'
import { hiddenProjects } from '@/features/workspace/hidden'
import { useWorkspace } from '@/features/workspace/store'
import type { Project } from '@/features/workspace/types'
import { cn } from '@/lib/utils'
import { ChevronRightIcon, EyeIcon } from 'lucide-react'
import { useRail } from '../store'
import { setProjectHidden } from '../utils'

export const HiddenProjects = ({ now }: { now: number }) => {
  const projects = useWorkspace((state) => state.projects)

  const hidden = useMemo(() => hiddenProjects(projects), [projects])
  return hidden.length === 0 ? null : <HiddenSection projects={hidden} now={now} />
}

const useWaitingProjects = (projects: Array<Project>, now: number) => {
  const approvals = useApprovals((state) => state.byThread)
  const questions = useQuestions((state) => state.byThread)
  const ids = useMemo(() => projects.map((project) => project.id), [projects])
  return useWorkspace(useShallow((state) => waitingProjects(ids, state.threads, approvals, questions, now)))
}

const HiddenSection = ({ projects, now }: { projects: Array<Project>; now: number }) => {
  const { t } = useLingui()
  const isOpen = useRail((state) => state.hiddenOpen)
  const toggleHidden = useRail((state) => state.toggleHidden)
  const waiting = useWaitingProjects(projects, now)

  const count = projects.length
  return (
    <section
      aria-label={t`Hidden projects`}
      className='flex max-h-[40cqh] min-h-10 flex-col border-t border-line px-2 py-1'
    >
      <button
        type='button'
        aria-expanded={isOpen}
        onClick={toggleHidden}
        className='flex h-8 shrink-0 items-center gap-2 rounded-[3px] pr-1.5 pl-2 text-[13px] text-muted-foreground focus-ring hover:bg-raise/60 hover:text-foreground'
      >
        <ChevronRightIcon
          aria-hidden
          className={cn('size-4 shrink-0 p-0.5 transition-transform', isOpen && 'rotate-90')}
        />
        <span className='min-w-0 flex-1 truncate text-left'>
          <Trans>Hidden projects ({count})</Trans>
        </span>
        {waiting.length > 0 ? <StatusRing state='needsYou' /> : null}
      </button>
      {isOpen ? (
        <div className='flex min-h-0 flex-col gap-px overflow-y-auto overscroll-contain'>
          {projects.map((project) => (
            <HiddenProjectRow key={project.id} project={project} needsYou={waiting.includes(project.id)} />
          ))}
        </div>
      ) : null}
    </section>
  )
}

const HiddenProjectRow = memo(({ project, needsYou }: { project: Project; needsYou: boolean }) => {
  const { t } = useLingui()
  const environments = useEnvironments((state) => state.environments)
  const openProject = useSettingsPage((state) => state.openProject)

  const name = withEnvironment(project.name, project.environmentId, environments)
  return (
    <div className='group/hidden relative flex h-8 shrink-0 items-center gap-2.5 rounded-[3px] pr-1.5 pl-2 hover:bg-raise/60'>
      <button
        type='button'
        aria-label={t`Settings of ${name}`}
        onClick={() => openProject(project.id)}
        className='absolute inset-0 rounded-[3px] outline-none focus-visible:ring-1 focus-visible:ring-ring focus-visible:ring-inset'
      />
      <ProjectAvatar project={project} size='sm' className='pointer-events-none' />
      <span className='pointer-events-none min-w-0 flex-1 truncate text-[13px] text-fg2 group-hover/hidden:text-foreground'>
        {name}
      </span>
      <IconTooltip label={t`Show project`}>
        <button
          type='button'
          aria-label={t`Show ${name}`}
          onClick={() => setProjectHidden(project, false)}
          className='relative icon-action opacity-0 focus-ring group-focus-within/hidden:opacity-100 group-hover/hidden:opacity-100'
        >
          <EyeIcon />
        </button>
      </IconTooltip>
      {needsYou ? <StatusRing state='needsYou' className='pointer-events-none' /> : null}
    </div>
  )
})

HiddenProjectRow.displayName = 'HiddenProjectRow'
