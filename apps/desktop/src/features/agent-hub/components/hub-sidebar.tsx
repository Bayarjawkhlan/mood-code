import { Trans, useLingui } from '@lingui/react/macro'
import { Button } from '@/components/ui/button'
import { revealInFinder } from '@/features/files/utils'
import { shortPath } from '@/features/skills/filter'
import { useSkills } from '@/features/skills/store'
import { useTranslate } from '@/lib/i18n'
import { cn } from '@/lib/utils'
import { CheckIcon, FolderOpenIcon, XIcon } from 'lucide-react'
import { SECTIONS } from '../constants'
import { groupFileCount } from '../filter'
import { useHub } from '../store'
import type { SectionId } from '../types'
import { openSection } from '../utils'
import { AgentTag } from './agent-tag'

const SectionCount = ({ id }: { id: SectionId }) => {
  const outOfSync = useHub((state) => state.sync?.agents.filter((agent) => agent.problems > 0).length ?? 0)
  const skills = useSkills((state) => state.scan?.skills.length ?? null)
  const instructions = useHub((state) => groupFileCount(state.groups.instructions))
  const hooks = useHub((state) => groupFileCount(state.groups.hooks))
  const configs = useHub((state) => groupFileCount(state.groups.configs))

  const count = 'font-mono text-[11px] text-muted-foreground tabular-nums'
  switch (id) {
    case 'overview':
      return outOfSync > 0 ? (
        <span className={cn(count, 'text-warn')}>
          <Trans>{outOfSync} to fix</Trans>
        </span>
      ) : null
    case 'skills':
      return skills === null ? null : <span className={count}>{skills}</span>
    case 'instructions':
      return <span className={count}>{instructions}</span>
    case 'hooks':
      return <span className={count}>{hooks}</span>
    case 'configs':
      return <span className={count}>{configs}</span>
  }
}

export const HubSidebar = () => {
  const { t } = useLingui()
  const translate = useTranslate()
  const section = useHub((state) => state.section)
  const agents = useHub((state) => state.agents)
  const sync = useHub((state) => state.sync)
  const filter = useHub((state) => state.agent)
  const setAgent = useHub((state) => state.setAgent)

  const shared = agents?.shared ?? ''
  const agentCount = agents?.agents.length ?? 0
  return (
    <nav aria-label={t`Agent Hub`} className='flex w-[220px] shrink-0 flex-col border-r border-line bg-rail'>
      <div className='flex flex-col gap-0.5 px-4 pt-4 pb-3'>
        <h1 className='text-[14px] font-medium'>
          <Trans>Agent Hub</Trans>
        </h1>
        <p className='text-[12px] text-muted-foreground'>
          <Trans>Everything your agents read</Trans>
        </p>
      </div>
      <ul className='flex flex-col gap-0.5 px-2'>
        {SECTIONS.map((entry) => {
          const Icon = entry.icon
          return (
            <li key={entry.id}>
              <button
                type='button'
                aria-current={entry.id === section ? 'page' : undefined}
                onClick={() => openSection(entry.id)}
                className={cn(
                  'flex h-7 w-full items-center gap-2 rounded-sm px-2 text-left text-[13px] text-fg2 focus-ring hover:bg-raise hover:text-foreground',
                  entry.id === section && 'bg-raise text-foreground'
                )}
              >
                <Icon className='size-3.5 shrink-0' />
                <span className='flex-1 truncate'>{translate(entry.label)}</span>
                <SectionCount id={entry.id} />
              </button>
            </li>
          )
        })}
      </ul>
      <div className='mt-4 flex items-center gap-2 border-t border-line px-4 pt-3 pb-1.5'>
        <span className='flex-1 label'>
          <Trans>Agents {agentCount}</Trans>
        </span>
        {filter !== null ? (
          <button
            type='button'
            onClick={() => setAgent(null)}
            className='flex items-center gap-1 text-[11px] text-muted-foreground hover:text-foreground'
          >
            <XIcon className='size-3' />
            <Trans>Clear</Trans>
          </button>
        ) : null}
      </div>
      <ul className='flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto px-2 pb-2'>
        {agents?.agents.map((agent) => {
          const problems = sync?.agents.find((row) => row.id === agent.id)?.problems ?? 0
          const isFiltered = filter === agent.id
          return (
            <li key={agent.id}>
              <button
                type='button'
                aria-pressed={isFiltered}
                onClick={() => setAgent(isFiltered ? null : agent.id)}
                className={cn(
                  'flex h-7 w-full items-center gap-2 rounded-sm px-2 text-left text-[13px] text-fg2 focus-ring hover:bg-raise hover:text-foreground',
                  isFiltered && 'bg-raise text-foreground'
                )}
              >
                <AgentTag id={agent.id} />
                <span className='flex-1 truncate'>{agent.name}</span>
                {sync === null ? null : problems > 0 ? (
                  <span className='font-mono text-[11px] text-warn'>
                    <Trans>{problems} to fix</Trans>
                  </span>
                ) : (
                  <CheckIcon aria-label={t`In sync`} className='size-3.5 text-ok' />
                )}
              </button>
            </li>
          )
        })}
        {agents?.agents.length === 0 ? (
          <li className='px-2 py-1 text-[12px] text-muted-foreground'>
            <Trans>No agents found on this Mac.</Trans>
          </li>
        ) : null}
      </ul>
      <div className='flex flex-col gap-1 border-t border-line px-4 py-3'>
        <span className='label'>
          <Trans>Shared folder</Trans>
        </span>
        <div className='flex items-center gap-2'>
          <span className='flex-1 truncate font-mono text-[12px] text-fg2'>
            {shortPath(shared, agents?.home ?? '')}
          </span>
          <Button size='xs' variant='ghost' disabled={shared === ''} onClick={() => revealInFinder(shared)}>
            <FolderOpenIcon />
            <Trans>Open</Trans>
          </Button>
        </div>
      </div>
    </nav>
  )
}
