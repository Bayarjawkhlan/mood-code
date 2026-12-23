import { useLingui } from '@lingui/react/macro'
import { Fragment, useEffect, useState } from 'react'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip'
import { useEnvironments } from '@/features/environments/store'
import { withEnvironment } from '@/features/environments/utils'
import { useProviders } from '@/features/models/store'
import { choiceLabel, providerLabel } from '@/features/models/utils'
import { SubThreadOrigin } from '@/features/orchestration/components/sub-thread-origin'
import { PrStateIcon } from '@/features/pull-requests/components/pr-state-icon'
import { useSettings } from '@/features/settings/store'
import { AgentLogo } from '@/features/threads/components/agent-logo'
import { NeedsApprovalBadge } from '@/features/threads/components/needs-approval-badge'
import { threadRootIn } from '@/features/threads/utils'
import { ProjectAvatar } from '@/features/workspace/components/project-avatar'
import { useWorkspace } from '@/features/workspace/store'
import type { Project, Thread } from '@/features/workspace/types'
import { runningSubagents, subagentsRunningLabel } from '@/features/workspace/utils'
import { ipc } from '@/lib/ipc'
import { cn } from '@/lib/utils'
import { BotIcon, GitBranchIcon, ServerIcon } from 'lucide-react'
import { HOVER_CARD_DELAY_MS } from '../constants'
import type { CardLineId } from '../row-layout'

const HOVER_CARD_CLASS = 'flex max-w-80 min-w-48 flex-col items-stretch gap-2 rounded-lg px-3 py-2.5'

type ThreadHoverCardProps = { thread: Thread; project: Project | null; children: React.ReactElement }

// Its own provider: the app's shared one skips the delay right after any tooltip closes.
export const ThreadHoverCard = ({ thread, project, children }: ThreadHoverCardProps) => {
  const isOn = useSettings((state) => state.hoverCard)

  if (!isOn) return children
  return (
    <TooltipProvider delayDuration={HOVER_CARD_DELAY_MS} skipDelayDuration={0}>
      <Tooltip>
        <TooltipTrigger asChild>{children}</TooltipTrigger>
        <TooltipContent side='right' align='start' sideOffset={8} className={HOVER_CARD_CLASS}>
          <HoverCardBody thread={thread} project={project} />
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  )
}

type HoverCardBodyProps = { thread: Thread; project: Project | null }

const HoverCardBody = ({ thread, project }: HoverCardBodyProps) => {
  const { t } = useLingui()
  const root = useWorkspace((state) => threadRootIn(state.projects, thread))
  const models = useProviders((state) => (thread.choice ? state.catalogs[thread.choice.instanceId]?.models : undefined))
  const isGithubOn = useSettings((state) => state.scmProviders.includes('github'))
  const environments = useEnvironments((state) => state.environments)
  const cardLines = useSettings((state) => state.hoverCardLines)

  const [branch, setBranch] = useState<string | null>(null)

  const showsBranch = cardLines.some((line) => line.id === 'branch' && line.shown)
  useEffect(() => {
    if (root === null || !showsBranch) return
    let isLive = true
    ipc
      .gitBranches(root)
      .then((branches) => isLive && setBranch(branches.current))
      .catch(() => undefined)
    return () => {
      isLive = false
    }
  }, [root, showsBranch])

  const running = runningSubagents(thread)
  const runsOn =
    thread.runsOn === undefined
      ? null
      : (environments.find((environment) => environment.id === thread.runsOn)?.name ?? t`a removed environment`)
  const lineOf = (id: CardLineId) => {
    switch (id) {
      case 'origin':
        return thread.parent ? (
          <SubThreadOrigin parent={thread.parent} instanceId={thread.choice?.instanceId ?? null} agent={thread.agent} />
        ) : null
      case 'project':
        return (
          <CardLine icon={<ProjectAvatar project={project} size='sm' />}>
            {withEnvironment(project?.name ?? t`No project`, thread.environmentId, environments)}
          </CardLine>
        )
      case 'branch':
        return branch ? (
          <CardLine icon={<GitBranchIcon className='size-4' />} className='text-muted-foreground/80'>
            {branch}
          </CardLine>
        ) : null
      case 'computer':
        return runsOn ? <CardLine icon={<ServerIcon className='size-4' />}>{t`Runs on ${runsOn}`}</CardLine> : null
      case 'agent':
        return (
          <CardLine icon={<AgentLogo agent={thread.agent} className='size-4' />}>
            {thread.choice ? choiceLabel(thread.choice, models) : providerLabel(thread.agent)}
          </CardLine>
        )
      case 'subAgents':
        return running > 0 ? (
          <CardLine icon={<BotIcon className='size-4' />}>{subagentsRunningLabel(running)}</CardLine>
        ) : null
      case 'pullRequests':
        return isGithubOn
          ? (thread.pullRequests ?? []).map((pullRequest) => (
              <CardLine
                key={`${pullRequest.repo}#${pullRequest.number}`}
                icon={<PrStateIcon state={pullRequest.state} className='size-4' />}
              >
                {`#${pullRequest.number} ${pullRequest.title ?? pullRequest.repo}`}
              </CardLine>
            ))
          : null
    }
  }
  return (
    <>
      <span className='truncate text-[0.8125rem] font-medium text-foreground'>{thread.title}</span>
      <NeedsApprovalBadge threadId={thread.id} />
      <div className='flex flex-col gap-1.5 text-[0.8125rem] text-muted-foreground empty:hidden'>
        {cardLines.map((line) => (line.shown ? <Fragment key={line.id}>{lineOf(line.id)}</Fragment> : null))}
      </div>
    </>
  )
}

type CardLineProps = { icon: React.ReactNode; className?: string; children: React.ReactNode }

const CardLine = ({ icon, className, children }: CardLineProps) => (
  <span className={cn('flex min-w-0 items-center gap-2', className)}>
    <span className='flex size-4 shrink-0 items-center justify-center'>{icon}</span>
    <span className='min-w-0 truncate'>{children}</span>
  </span>
)
