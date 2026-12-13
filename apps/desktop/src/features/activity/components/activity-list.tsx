import { plural } from '@lingui/core/macro'
import { Trans, useLingui } from '@lingui/react/macro'
import { useNavigate } from '@tanstack/react-router'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Spinner } from '@/components/ui/spinner'
import { useEnvironments } from '@/features/environments/store'
import { openPage } from '@/features/shell/utils'
import { openThreadById } from '@/features/threads/utils'
import { ProjectAvatar } from '@/features/workspace/components/project-avatar'
import { useWorkspace } from '@/features/workspace/store'
import { formatSize } from '@/features/worktrees/names'
import { useTranslate } from '@/lib/i18n'
import { ipc } from '@/lib/ipc'
import { EllipsisIcon } from 'lucide-react'
import { activityView } from '../rows'
import { useActivityPanel } from '../store'
import type { ActivityGroup, ActivityRow } from '../types'
import {
  closeActivityPanel,
  formatCpu,
  openTerminalTab,
  subjectTitle,
  useActivityContext,
  usePolled,
  whereName
} from '../utils'
import { MemoryBar } from './memory-bar'

export const ActivityList = () => {
  const { data, error } = usePolled(ipc.activityRead)
  const context = useActivityContext()

  if (data === null) {
    return (
      <div className='flex h-full items-center justify-center p-6 text-sm text-muted-foreground'>
        {error ?? <Spinner />}
      </div>
    )
  }

  const view = activityView(data, context)
  return (
    <div className='flex flex-col gap-3 p-2.5'>
      <MemoryBar totals={view.totals} />
      <div className='flex items-center gap-2 px-1.5'>
        <span className='flex-1' />
        <span className='w-12 text-right label'>
          <Trans>CPU</Trans>
        </span>
        <span className='w-16 text-right label'>
          <Trans context='RAM'>Memory</Trans>
        </span>
        <span className='size-5' />
      </div>
      {view.groups.map((group) => (
        <Group key={group.id} group={group} />
      ))}
    </div>
  )
}

const Group = ({ group }: { group: ActivityGroup }) => {
  useTranslate()
  const projectId = group.where.kind === 'project' ? group.where.projectId : null
  const project = useWorkspace((state) => state.projects.find((candidate) => candidate.id === projectId) ?? null)

  return (
    <section className='flex flex-col'>
      <h3 className='flex items-center gap-2 px-1.5 pb-1 text-xs font-medium text-fg2'>
        {project ? <ProjectAvatar project={project} size='sm' /> : null}
        <span className='min-w-0 flex-1 truncate'>{whereName(group.where)}</span>
        {group.memory > 0 ? (
          <span className='w-16 shrink-0 text-right font-mono text-[11px] font-normal text-muted-foreground tabular-nums'>
            {formatSize(group.memory)}
          </span>
        ) : null}
        <span className='size-5 shrink-0' />
      </h3>
      {group.rows.map((row) => (
        <Row key={row.id} row={row} />
      ))}
    </section>
  )
}

const Row = ({ row }: { row: ActivityRow }) => {
  const { t } = useLingui()
  const navigate = useNavigate()
  const environmentName = useEnvironments(
    (state) => state.environments.find((environment) => environment.id === row.environmentId)?.name ?? null
  )
  const askStop = useActivityPanel((state) => state.askStop)

  const { subject } = row
  const title = subjectTitle(subject)
  const threadId = subject.kind === 'thread' && subject.title !== null ? subject.threadId : null
  const tabId = subject.kind === 'terminal' ? subject.tabId : null
  const canOpen = threadId !== null || tabId !== null
  const canStop = row.pid !== null && subject.kind !== 'app'

  const handleOpen = () => {
    closeActivityPanel()
    if (threadId !== null) openThreadById(threadId)
    else if (subject.kind === 'terminal' && tabId !== null) {
      openPage('workspace', navigate)
      openTerminalTab(tabId, subject.cwdKey)
    }
  }

  const handleStop = () => {
    if (row.pid !== null) askStop({ pid: row.pid, threadId, name: title })
  }

  const sharedBy = subject.kind === 'server' ? subject.threads : 0
  const serverDetail =
    sharedBy === 0 ? t`Idle` : plural(sharedBy, { one: 'Shared by # thread', other: 'Shared by # threads' })
  const remoteDetail = environmentName === null ? t`Running on another environment` : t`Running on ${environmentName}`
  const detail = row.environmentId !== null ? remoteDetail : subject.kind === 'server' ? serverDetail : null
  return (
    <div className='group flex h-8 items-center gap-2 rounded-[3px] px-1.5 text-[13px] hover:bg-raise/60'>
      <div className='flex min-w-0 flex-1 items-baseline gap-2'>
        <span className='truncate'>{title}</span>
        {detail === null ? null : <span className='truncate text-xs text-muted-foreground'>{detail}</span>}
      </div>
      {row.usage === null ? null : (
        <>
          <span className='w-12 shrink-0 text-right font-mono text-xs text-muted-foreground tabular-nums'>
            {formatCpu(row.usage.cpu)}
          </span>
          <span className='w-16 shrink-0 text-right font-mono text-xs tabular-nums'>
            {formatSize(row.usage.memory)}
          </span>
        </>
      )}
      {canOpen || canStop ? (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button
              type='button'
              aria-label={t`Actions for ${title}`}
              className='icon-action opacity-0 group-hover:opacity-100 focus-visible:opacity-100 data-[state=open]:opacity-100'
            >
              <EllipsisIcon />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align='end'>
            {canOpen ? (
              <DropdownMenuItem onSelect={handleOpen}>
                <Trans>Open</Trans>
              </DropdownMenuItem>
            ) : null}
            {canStop ? (
              <DropdownMenuItem variant='destructive' onSelect={handleStop}>
                <Trans>Stop…</Trans>
              </DropdownMenuItem>
            ) : null}
          </DropdownMenuContent>
        </DropdownMenu>
      ) : (
        <span className='size-5 shrink-0' />
      )}
    </div>
  )
}
