import type { ReactNode } from 'react'
import { StatusRing } from '@/components/status-ring'
import type { RingState } from '@/components/status-ring'
import { useProviders } from '@/features/models/store'
import type { ModelChoice } from '@/features/models/types'
import { choiceLabel, providerLabel } from '@/features/models/utils'
import { UnmergedFlag } from '@/features/orchestration/components/auto-close'
import { PrThreadBadge } from '@/features/pull-requests/components/pr-thread-badge'
import { IconTooltip } from '@/features/shortcuts/components/icon-button'
import { AgentLogo } from '@/features/threads/components/agent-logo'
import { ProjectAvatar } from '@/features/workspace/components/project-avatar'
import type { LinkedPullRequest, Project } from '@/features/workspace/types'
import type { AgentKind } from '@/lib/ipc'
import { cn } from '@/lib/utils'
import { BotIcon, MonitorIcon, PinIcon } from 'lucide-react'
import type { LineChanges, RowForms, RowItem, RowPlan, RowSlot } from '../row-layout'

export type ThreadRowView = {
  ring: RingState
  title: string
  isUnread: boolean
  // `timer` is set while a finished sub-thread counts down to closing; it shows even when the time is hidden.
  time: ReactNode
  timer: ReactNode
  onTimeHover?: (event: React.PointerEvent<HTMLElement>) => void
  isPinned: boolean
  pullRequest: LinkedPullRequest | null
  unmerged: number | undefined
  helpers: { count: number; label: string } | null
  branch: string | null
  project: Project | null
  projectName: string
  // The project a sub-thread answers a question about.
  asked?: Project | null
  agent: AgentKind
  choice: ModelChoice | null
  computer: string | null
  changes: LineChanges | null
}

// The preview's rows wear it too, so both look the same.
export const THREAD_ROW_CLASS =
  'group/row relative flex shrink-0 items-center gap-2.5 rounded-[3px] py-1.5 pr-1.5 text-[13px] text-fg2'

export const shownItems = (view: ThreadRowView) => {
  const shown = new Set<RowItem>(['title', 'time', 'agent'])
  if (view.isPinned) shown.add('pin')
  if (view.pullRequest) shown.add('pullRequest')
  if (view.helpers || view.unmerged !== undefined) shown.add('subAgents')
  if (view.branch !== null) shown.add('branch')
  if (view.project) shown.add('project')
  if (view.computer !== null) shown.add('computer')
  if (view.changes) shown.add('changes')
  return shown
}

type ThreadRowContentProps = {
  plan: RowPlan
  forms: RowForms
  sameHeight: boolean
  view: ThreadRowView
  actions?: ReactNode
}

// Every part lets the pointer through to the row's link under it, except what has its own click or tooltip.
export const ThreadRowContent = ({ plan, forms, sameHeight, view, actions }: ThreadRowContentProps) => {
  const slots = [...plan.lines.flat(), ...plan.beside]
  const hasTime = slots.includes('time')
  const marks = (
    <>
      {slots.includes('subAgents') ? null : <UnmergedFlag files={view.unmerged} />}
      {hasTime || !view.timer ? null : <TimeText view={view} timerOnly />}
      {hasTime ? null : actions}
    </>
  )
  const isAside = plan.beside.length > 0 || !plan.lines.some((line) => line.includes('space'))

  const renderSlots = (line: ReadonlyArray<RowSlot>) =>
    line.map((slot, index) =>
      slot === 'space' ? (
        <span key={`space-${index}`} aria-hidden className='pointer-events-none min-w-0 flex-1' />
      ) : (
        <RowPart
          key={slot}
          item={slot}
          view={view}
          forms={forms}
          sameHeight={sameHeight}
          grows={!line.includes('space')}
          isBesideTitle={line === plan.beside || line.includes('title')}
          actions={actions}
        />
      )
    )

  return (
    <>
      <StatusRing state={view.ring} className='pointer-events-none' />
      {view.asked ? <ProjectAvatar project={view.asked} size='xs' className='pointer-events-none' /> : null}
      <span className='pointer-events-none flex min-w-0 flex-1 flex-col'>
        {plan.lines.map((line, index) => {
          const endsHere = index === 0 && !isAside
          return line.length === 1 && line[0] === 'title' && !endsHere ? (
            <RowTitle key='title' view={view} form={forms.title} sameHeight={sameHeight} />
          ) : (
            <span
              key={index}
              className={cn(
                'flex min-w-0 items-center',
                line.includes('title') ? 'gap-2.5' : 'h-4 gap-2 text-[11px] leading-4 text-muted-foreground'
              )}
            >
              {renderSlots(line)}
              {endsHere ? marks : null}
            </span>
          )
        })}
      </span>
      {isAside ? (
        <>
          {renderSlots(plan.beside)}
          {marks}
        </>
      ) : null}
    </>
  )
}

type RowTitleProps = { view: ThreadRowView; form: RowForms['title']; sameHeight: boolean; className?: string }

const RowTitle = ({ view, form, sameHeight, className }: RowTitleProps) => (
  <span
    className={cn(
      form === 'two' ? 'line-clamp-2 break-words' : 'truncate',
      form === 'two' && sameHeight && 'min-h-[2lh]',
      view.isUnread && 'font-medium',
      className
    )}
  >
    {view.title}
  </span>
)

type RowPartProps = {
  item: RowItem
  view: ThreadRowView
  forms: RowForms
  sameHeight: boolean
  grows: boolean
  // Text beside the title gives way to it.
  isBesideTitle: boolean
  actions: ReactNode
}

const RowPart = ({ item, view, forms, sameHeight, grows, isBesideTitle, actions }: RowPartProps) => {
  switch (item) {
    case 'title':
      return (
        <RowTitle view={view} form={forms.title} sameHeight={sameHeight} className={cn('min-w-0', grows && 'flex-1')} />
      )
    case 'time':
      return (
        <>
          <TimeText view={view} />
          {actions}
        </>
      )
    case 'pin':
      return <PinIcon aria-hidden className='pointer-events-none size-3 shrink-0 text-muted-foreground' />
    case 'pullRequest':
      return view.pullRequest ? (
        <PrThreadBadge pullRequest={view.pullRequest} className='font-mono text-[11px]' />
      ) : null
    case 'subAgents':
      return (
        <>
          <UnmergedFlag files={view.unmerged} />
          {view.helpers ? (
            <IconTooltip label={view.helpers.label}>
              <span
                aria-hidden
                className='pointer-events-auto relative flex shrink-0 items-center gap-0.5 font-mono text-[11px] text-muted-foreground'
              >
                <BotIcon className='size-3' />
                {view.helpers.count}
              </span>
            </IconTooltip>
          ) : null}
        </>
      )
    case 'branch':
      return (
        <RowText isBesideTitle={isBesideTitle} className='font-mono'>
          {view.branch}
        </RowText>
      )
    case 'project':
      return (
        <RowText isBesideTitle={isBesideTitle} icon={<ProjectAvatar project={view.project} size='xs' />}>
          {forms.project === 'name' ? view.projectName : null}
        </RowText>
      )
    case 'agent':
      return (
        <WholeOrIcon isBesideTitle={isBesideTitle} icon={<AgentLogo agent={view.agent} className='size-3' />}>
          {forms.agent === 'model' ? <ModelName agent={view.agent} choice={view.choice} /> : null}
        </WholeOrIcon>
      )
    case 'computer':
      return (
        <RowText isBesideTitle={isBesideTitle} icon={<MonitorIcon className='size-3 shrink-0' />}>
          {view.computer}
        </RowText>
      )
    case 'changes':
      return view.changes ? (
        <span className='pointer-events-none flex shrink-0 gap-1 font-mono text-[11px] tabular-nums'>
          <span className='text-diff-added'>+{view.changes.added}</span>
          <span className='text-diff-deleted'>−{view.changes.removed}</span>
        </span>
      ) : null
  }
}

const ModelName = ({ agent, choice }: { agent: AgentKind; choice: ModelChoice | null }) => {
  const models = useProviders((state) => (choice ? state.catalogs[choice.instanceId]?.models : undefined))

  return choice ? choiceLabel(choice, models) : providerLabel(agent)
}

type RowTextProps = { isBesideTitle: boolean; icon?: ReactNode; className?: string; children: ReactNode }

const RowText = ({ isBesideTitle, icon, className, children }: RowTextProps) => (
  <span
    className={cn(
      'pointer-events-none flex items-center gap-1.5 text-[11px] leading-4 text-muted-foreground',
      children ? 'min-w-0' : 'shrink-0',
      isBesideTitle && 'max-w-2/5'
    )}
  >
    {icon}
    {children ? <span className={cn('truncate', className)}>{children}</span> : null}
  </span>
)

// A name without room for all of it wraps to a second line, which is cut off, and leaves the icon alone.
const WholeOrIcon = ({ isBesideTitle, icon, children }: Omit<RowTextProps, 'className'>) => (
  <span
    className={cn(
      'pointer-events-none flex h-4 min-w-3 flex-wrap content-start gap-x-1.5 overflow-hidden text-[11px] leading-4 text-muted-foreground',
      isBesideTitle && 'max-w-2/5'
    )}
  >
    <span className='flex h-4 items-center'>{icon}</span>
    {children ? <span className='whitespace-nowrap'>{children}</span> : null}
  </span>
)

const TimeText = ({ view, timerOnly = false }: { view: ThreadRowView; timerOnly?: boolean }) => (
  <span
    onPointerEnter={timerOnly ? undefined : view.onTimeHover}
    className='pointer-events-auto relative shrink-0 font-mono text-[11px] text-muted-foreground tabular-nums group-focus-within/row:hidden group-hover/row:hidden group-has-data-[state=open]/row:hidden'
  >
    {view.timer ?? view.time}
  </span>
)
