import { BotIcon, GitBranchIcon } from 'lucide-react'
import { useEffect, useState } from 'react'

import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip'
import { useProviders } from '@/features/models/store'
import { choiceLabel, providerLabel } from '@/features/models/utils'
import { AgentLogo } from '@/features/sessions/components/agent-logo'
import { sessionRootIn } from '@/features/sessions/utils'
import { ProjectAvatar } from '@/features/workspace/components/project-avatar'
import { useWorkspace } from '@/features/workspace/store'
import type { Project, Session } from '@/features/workspace/types'
import { runningSubagents, subagentsRunningLabel } from '@/features/workspace/utils'
import { ipc } from '@/lib/ipc'
import { cn } from '@/lib/utils'

import { HOVER_CARD_DELAY_MS } from '../constants'

type SessionHoverCardProps = { session: Session; project: Project | null; children: React.ReactElement }

// Its own provider: the app's shared one skips the delay right after any tooltip closes.
export const SessionHoverCard = ({ session, project, children }: SessionHoverCardProps) => (
  <TooltipProvider delayDuration={HOVER_CARD_DELAY_MS} skipDelayDuration={0}>
    <Tooltip>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipContent
        side="right"
        align="start"
        sideOffset={8}
        className="flex max-w-80 min-w-48 flex-col items-stretch gap-2 rounded-lg px-3 py-2.5"
      >
        <HoverCardBody session={session} project={project} />
      </TooltipContent>
    </Tooltip>
  </TooltipProvider>
)

type HoverCardBodyProps = { session: Session; project: Project | null }

const HoverCardBody = ({ session, project }: HoverCardBodyProps) => {
  const root = useWorkspace((state) => sessionRootIn(state.projects, session))
  const models = useProviders((state) =>
    session.choice ? state.catalogs[session.choice.instanceId]?.models : undefined
  )

  const [branch, setBranch] = useState<string | null>(null)

  useEffect(() => {
    if (root === null) return
    let isLive = true
    ipc
      .gitBranches(root)
      .then((branches) => isLive && setBranch(branches.current))
      .catch(() => undefined)
    return () => {
      isLive = false
    }
  }, [root])

  const running = runningSubagents(session)
  return (
    <>
      <span className="truncate text-[0.8125rem] font-medium text-foreground">{session.title}</span>
      <div className="flex flex-col gap-1.5 text-[0.8125rem] text-muted-foreground">
        <CardLine icon={<ProjectAvatar project={project} size="sm" />}>{project?.name ?? 'No project'}</CardLine>
        {branch ? (
          <CardLine icon={<GitBranchIcon className="size-4" />} className="text-muted-foreground/80">
            {branch}
          </CardLine>
        ) : null}
        <CardLine icon={<AgentLogo agent={session.agent} className="size-4" />}>
          {session.choice ? choiceLabel(session.choice, models) : providerLabel(session.agent)}
        </CardLine>
        {running > 0 ? (
          <CardLine icon={<BotIcon className="size-4" />}>{subagentsRunningLabel(running)}</CardLine>
        ) : null}
      </div>
    </>
  )
}

type CardLineProps = { icon: React.ReactNode; className?: string; children: React.ReactNode }

const CardLine = ({ icon, className, children }: CardLineProps) => (
  <span className={cn('flex min-w-0 items-center gap-2', className)}>
    <span className="flex size-4 shrink-0 items-center justify-center">{icon}</span>
    <span className="min-w-0 truncate">{children}</span>
  </span>
)
