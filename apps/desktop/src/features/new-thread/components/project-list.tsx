import { Plural, Trans, useLingui } from '@lingui/react/macro'
import { useEffect, useRef } from 'react'
import type { ReactNode } from 'react'
import { isConnected } from '@/features/environments/utils'
import { ProjectAvatar } from '@/features/workspace/components/project-avatar'
import { NO_PROJECT } from '@/features/workspace/constants'
import type { Project, ProjectChoice } from '@/features/workspace/types'
import { cn } from '@/lib/utils'
import { CheckIcon, PlusIcon, SearchIcon } from 'lucide-react'
import type { ProjectGroup } from '../utils'

type ProjectListProps = {
  groups: Array<ProjectGroup>
  selected: ProjectChoice
  lastUsedId: string | null
  threadCounts: Record<string, number>
  query: string
  onQueryChange: (query: string) => void
  onSelect: (choice: ProjectChoice) => void
  onAddProject: () => void
  onFilterKeyDown: (event: React.KeyboardEvent<HTMLInputElement>) => void
}

export const ProjectList = ({
  groups,
  selected,
  lastUsedId,
  threadCounts,
  query,
  onQueryChange,
  onSelect,
  onAddProject,
  onFilterKeyDown
}: ProjectListProps) => {
  const { t } = useLingui()

  const listRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    listRef.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' })
  }, [selected])

  const heading = (group: ProjectGroup) => {
    switch (group.kind) {
      case 'pinned':
        return t`Pinned`
      case 'others':
        return groups.some((candidate) => candidate.kind === 'pinned') ? t`Others` : t`Projects`
      case 'remote':
        return group.environment.name
    }
  }

  const meta = (project: Project) =>
    project.id === lastUsedId ? (
      <Trans>last used</Trans>
    ) : (
      <Plural value={threadCounts[project.id] ?? 0} one='# thread' other='# threads' />
    )

  return (
    <div className='flex min-w-0 flex-col gap-2 p-3'>
      <div className='flex items-center justify-between px-1'>
        <span className='label'>
          <Trans>Project</Trans>
        </span>
        <span className='font-mono text-[11px] text-muted-foreground'>
          <Trans>↑↓ to pick</Trans>
        </span>
      </div>
      <label className='flex h-8 items-center gap-2 input-field px-2.5'>
        <SearchIcon aria-hidden className='size-3.5 shrink-0 text-muted-foreground' />
        <input
          value={query}
          placeholder={t`Filter projects`}
          aria-label={t`Filter projects`}
          onChange={(event) => onQueryChange(event.target.value)}
          onKeyDown={onFilterKeyDown}
          className='min-w-0 flex-1 bg-transparent text-[13px] outline-none placeholder:text-muted-foreground'
        />
      </label>
      <div
        ref={listRef}
        role='listbox'
        aria-label={t`Project`}
        className='-mx-1 flex max-h-64 flex-col overflow-y-auto px-1'
      >
        {groups.map((group) => (
          <div key={group.key} role='group' aria-label={heading(group)} className='flex flex-col'>
            <span className='px-2 pt-2 pb-1 label'>{heading(group)}</span>
            {group.projects.map((project) => (
              <ProjectRow
                key={project.id}
                isSelected={selected === project.id}
                isDimmed={group.kind === 'remote' && !isConnected(group.environment.status)}
                avatar={<ProjectAvatar project={project} size='md' />}
                name={project.name}
                meta={meta(project)}
                onSelect={() => onSelect(project.id)}
              />
            ))}
          </div>
        ))}
        <div className='mt-1 flex flex-col'>
          <ProjectRow
            isSelected={selected === NO_PROJECT}
            avatar={<ProjectAvatar project={null} size='md' />}
            name={t`No project`}
            meta={<Trans>scratch folder</Trans>}
            onSelect={() => onSelect(NO_PROJECT)}
          />
          <button
            type='button'
            onClick={onAddProject}
            className='flex h-9 items-center gap-2.5 rounded px-2 text-left text-[13px] text-fg2 focus-ring hover:bg-raise hover:text-foreground'
          >
            <span className='flex size-5 items-center justify-center'>
              <PlusIcon className='size-3.5' />
            </span>
            <Trans>Add a project folder…</Trans>
          </button>
        </div>
      </div>
    </div>
  )
}

type ProjectRowProps = {
  isSelected: boolean
  isDimmed?: boolean
  avatar: ReactNode
  name: string
  meta: ReactNode
  onSelect: () => void
}

const ProjectRow = ({ isSelected, isDimmed, avatar, name, meta, onSelect }: ProjectRowProps) => (
  <button
    type='button'
    role='option'
    aria-selected={isSelected}
    tabIndex={-1}
    onClick={onSelect}
    className={cn(
      'flex h-9 shrink-0 items-center gap-2.5 rounded px-2 text-left text-[13px] text-foreground hover:bg-raise',
      isSelected && 'bg-raise',
      isDimmed && 'opacity-60'
    )}
  >
    {avatar}
    <span className='min-w-0 flex-1 truncate'>{name}</span>
    <span className='shrink-0 font-mono text-[11px] text-muted-foreground'>{meta}</span>
    <CheckIcon aria-hidden className={cn('size-3.5 shrink-0', !isSelected && 'invisible')} />
  </button>
)
