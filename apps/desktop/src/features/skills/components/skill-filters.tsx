import { Trans, useLingui } from '@lingui/react/macro'
import type { ReactNode } from 'react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Separator } from '@/components/ui/separator'
import { useTranslate } from '@/lib/i18n'
import type { Skill, SkillAgent } from '@/lib/ipc'
import { CheckIcon, ListFilterIcon } from 'lucide-react'
import { AGENT_LABELS, FILTER_AGENTS } from '../constants'
import { activeFilterCount, agentCounts, projectCounts } from '../filter'
import { useSkills } from '../store'
import type { SkillFilters as Filters } from '../types'

type OptionProps = { isChecked: boolean; count?: number; onSelect: () => void; children: ReactNode }

const Option = ({ isChecked, count, onSelect, children }: OptionProps) => (
  <button
    type='button'
    role='menuitemradio'
    aria-checked={isChecked}
    onClick={onSelect}
    className='flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-[13px] hover:bg-accent'
  >
    <CheckIcon className={isChecked ? 'size-3.5' : 'invisible size-3.5'} />
    <span className='min-w-0 flex-1 truncate'>{children}</span>
    {count === undefined ? null : <span className='text-xs text-muted-foreground tabular-nums'>{count}</span>}
  </button>
)

const Heading = ({ children }: { children: ReactNode }) => (
  <p className='px-2 pt-1.5 pb-1 text-xs font-medium text-muted-foreground'>{children}</p>
)

type SkillFiltersProps = { skills: ReadonlyArray<Skill>; filters: Filters }

export const SkillFilters = ({ skills, filters }: SkillFiltersProps) => {
  const { t } = useLingui()
  const translate = useTranslate()
  const setAgent = useSkills((state) => state.setAgent)
  const setProjectId = useSkills((state) => state.setProjectId)
  const clearFilters = useSkills((state) => state.clearFilters)

  const counts = agentCounts(skills, filters)
  const agents: ReadonlyArray<SkillAgent> = counts.has('gemini') ? [...FILTER_AGENTS, 'gemini'] : FILTER_AGENTS
  const projects = projectCounts(skills, filters)
  const active = activeFilterCount(filters)
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button variant='ghost' size='sm' aria-label={t`Filters`}>
          <ListFilterIcon data-icon='inline-start' />
          <Trans>Filters</Trans>
          {active > 0 ? <Badge className='h-4 min-w-4 px-1 tabular-nums'>{active}</Badge> : null}
        </Button>
      </PopoverTrigger>
      <PopoverContent align='end' className='w-64 p-1'>
        <div role='menu' aria-label={t`Filter by agent`}>
          <Heading>
            <Trans>Filter by agent</Trans>
          </Heading>
          <Option isChecked={filters.agent === null} onSelect={() => setAgent(null)}>
            <Trans>All agents</Trans>
          </Option>
          {agents.map((agent) => (
            <Option
              key={agent}
              isChecked={filters.agent === agent}
              count={counts.get(agent) ?? 0}
              onSelect={() => setAgent(agent)}
            >
              {translate(AGENT_LABELS[agent])}
            </Option>
          ))}
        </div>
        <Separator className='my-1' />
        <div role='menu' aria-label={t`Project`} className='max-h-56 overflow-y-auto'>
          <Heading>
            <Trans>Project</Trans>
          </Heading>
          <Option isChecked={filters.projectId === null} onSelect={() => setProjectId(null)}>
            <Trans>All projects</Trans>
          </Option>
          {projects.map((project) => (
            <Option
              key={project.projectId}
              isChecked={filters.projectId === project.projectId}
              count={project.count}
              onSelect={() => setProjectId(project.projectId)}
            >
              {project.projectName}
            </Option>
          ))}
        </div>
        <Separator className='my-1' />
        <Button variant='ghost' size='sm' className='w-full' disabled={active === 0} onClick={clearFilters}>
          <Trans>Clear filters</Trans>
        </Button>
      </PopoverContent>
    </Popover>
  )
}
