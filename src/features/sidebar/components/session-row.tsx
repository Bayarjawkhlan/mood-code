import { Link, useNavigate, useParams } from '@tanstack/react-router'
import { AlarmClockIcon, CheckIcon, GitForkIcon, RotateCcwIcon, SunIcon, Trash2Icon } from 'lucide-react'
import { memo, useEffect, useState } from 'react'

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger
} from '@/components/ui/alert-dialog'
import { ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuTrigger } from '@/components/ui/context-menu'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { AgentLogo } from '@/features/sessions/components/agent-logo'
import { deleteSession, forkSession } from '@/features/sessions/utils'
import { ProjectAvatar } from '@/features/workspace/components/project-avatar'
import { SNOOZE_OPTIONS } from '@/features/workspace/constants'
import { useWorkspace } from '@/features/workspace/store'
import type { Session, SessionBucket } from '@/features/workspace/types'
import { formatDuration, lastActivityAt, relativeTime, snoozeUntil } from '@/features/workspace/utils'
import { cn } from '@/lib/utils'

import { sessionRowLabel, showDateTitle } from '../utils'

const useSessionProject = (session: Session) =>
  useWorkspace((state) => state.projects.find((project) => project.id === session.projectId) ?? null)

type SessionRowProps = { session: Session; now: number }

export const SessionRow = memo(({ session, now }: SessionRowProps) => {
  const params = useParams({ strict: false })
  const navigate = useNavigate()

  const project = useSessionProject(session)
  const updateSession = useWorkspace((state) => state.updateSession)

  const handleFork = async () => {
    const forkId = await forkSession(session.id, null)
    if (forkId) void navigate({ to: '/sessions/$sessionId', params: { sessionId: forkId } })
  }

  const isActive = params.sessionId === session.id
  const isRunning = session.turnStartedAt !== null
  const activityAt = lastActivityAt(session)
  const projectName = project?.name ?? 'No project'
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>
        <div
          className={cn(
            'group/row relative flex flex-col gap-0.5 rounded-md px-2 py-1.5 hover:bg-sidebar-accent/60 has-data-[state=open]:bg-sidebar-accent/60',
            isActive && 'bg-sidebar-accent hover:bg-sidebar-accent'
          )}
        >
          <Link
            to="/sessions/$sessionId"
            params={{ sessionId: session.id }}
            aria-label={sessionRowLabel(session, projectName, now)}
            title={session.title}
            className="absolute inset-0 rounded-md focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-none"
          />
          <div className="pointer-events-none flex h-4 items-center gap-1.5 text-[11px] text-muted-foreground">
            <ProjectAvatar project={project} size="xs" />
            <span className="min-w-0 flex-1 truncate">{projectName}</span>
            <span
              onPointerEnter={isRunning ? undefined : showDateTitle(activityAt)}
              className="pointer-events-auto relative shrink-0 tabular-nums"
            >
              {isRunning ? 'now' : relativeTime(activityAt, now)}
            </span>
          </div>
          <div className="pointer-events-none flex items-center gap-1.5 text-[13px] leading-5 text-foreground">
            {session.unread ? (
              <span role="img" aria-label="Unread result" className="size-1.5 shrink-0 rounded-full bg-[#61afef]" />
            ) : null}
            <span className={cn('min-w-0 truncate', session.unread && 'font-medium')}>{session.title}</span>
          </div>
          <div className="pointer-events-none flex h-4 items-center gap-2 text-[11px] text-muted-foreground">
            <span className="min-w-0 flex-1 truncate">
              {isRunning && session.turnStartedAt !== null ? (
                <RunningStatus startedAt={session.turnStartedAt} />
              ) : (
                <TurnSummary session={session} />
              )}
            </span>
            <AgentLogo
              agent={session.agent}
              className="size-3 group-focus-within/row:hidden group-hover/row:hidden group-has-data-[state=open]/row:hidden"
            />
            <div className="pointer-events-auto relative hidden shrink-0 items-center gap-0.5 group-focus-within/row:flex group-hover/row:flex group-has-data-[state=open]/row:flex">
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <button
                    type="button"
                    aria-label="Snooze"
                    title="Snooze"
                    className="icon-action size-4! [&>svg]:size-3!"
                  >
                    <AlarmClockIcon />
                  </button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="min-w-44">
                  <DropdownMenuGroup>
                    <DropdownMenuLabel>Snooze</DropdownMenuLabel>
                    {SNOOZE_OPTIONS.map((option) => (
                      <DropdownMenuItem
                        key={option.id}
                        onSelect={() => updateSession(session.id, { snoozedUntil: snoozeUntil(option.id, new Date()) })}
                      >
                        {option.label}
                      </DropdownMenuItem>
                    ))}
                  </DropdownMenuGroup>
                </DropdownMenuContent>
              </DropdownMenu>
              <button
                type="button"
                aria-label="Settle"
                title="Settle"
                onClick={() => updateSession(session.id, { settledAt: Date.now() })}
                className="icon-action size-4! [&>svg]:size-3!"
              >
                <CheckIcon />
              </button>
            </div>
          </div>
        </div>
      </ContextMenuTrigger>
      <ContextMenuContent className="min-w-44">
        <ContextMenuItem disabled={session.externalId === null} onSelect={() => void handleFork()}>
          <GitForkIcon />
          Fork session
        </ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>
  )
})

type RunningStatusProps = { startedAt: number }

const RunningStatus = ({ startedAt }: RunningStatusProps) => {
  const [now, setNow] = useState(() => Date.now())

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [])

  return (
    <span className="flex items-center gap-1.5 text-foreground">
      <span className="size-1.5 animate-pulse rounded-full bg-[#61afef]" />
      <span className="tabular-nums">Running · {formatDuration(now - startedAt)}</span>
    </span>
  )
}

type TurnSummaryProps = { session: Session }

const TurnSummary = ({ session }: TurnSummaryProps) => {
  switch (session.lastTurnStatus) {
    case null:
      return null
    case 'done':
      return session.lastTurnDurationMs === null ? (
        <span>Worked</span>
      ) : (
        <span className="tabular-nums">Worked {formatDuration(session.lastTurnDurationMs)}</span>
      )
    case 'failed':
      return <span className="text-[#ef596f]">Failed</span>
    case 'stopped':
      return <span>Stopped</span>
  }
}

type ParkedRowProps = { session: Session; bucket: Exclude<SessionBucket, 'active'>; now: number }

export const ParkedRow = memo(({ session, bucket, now }: ParkedRowProps) => {
  const params = useParams({ strict: false })

  const project = useSessionProject(session)
  const updateSession = useWorkspace((state) => state.updateSession)

  const isActive = params.sessionId === session.id
  const activityAt = lastActivityAt(session)
  return (
    <div
      className={cn(
        'group/row relative flex h-7 items-center gap-2 rounded-md px-2 text-[13px] text-muted-foreground hover:bg-sidebar-accent/60 hover:text-foreground',
        isActive && 'bg-sidebar-accent text-foreground'
      )}
    >
      <Link
        to="/sessions/$sessionId"
        params={{ sessionId: session.id }}
        aria-label={sessionRowLabel(session, project?.name ?? 'No project', now)}
        title={session.title}
        className="absolute inset-0 rounded-md focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-none"
      />
      <ProjectAvatar project={project} size="xs" className="pointer-events-none" />
      <span className="pointer-events-none min-w-0 flex-1 truncate">{session.title}</span>
      <span className="shrink-0 text-[11px] tabular-nums group-focus-within/row:hidden group-hover/row:hidden">
        {relativeTime(activityAt, now)}
      </span>
      <div className="relative hidden shrink-0 items-center gap-0.5 group-focus-within/row:flex group-hover/row:flex">
        {bucket === 'settled' ? (
          <>
            <RowAction label="Restore" onClick={() => updateSession(session.id, { settledAt: null })}>
              <RotateCcwIcon />
            </RowAction>
            <AlertDialog>
              <AlertDialogTrigger asChild>
                <button type="button" aria-label="Delete" title="Delete" className="icon-action">
                  <Trash2Icon />
                </button>
              </AlertDialogTrigger>
              <AlertDialogContent>
                <AlertDialogHeader>
                  <AlertDialogTitle>Delete this session?</AlertDialogTitle>
                  <AlertDialogDescription>
                    “{session.title}” and its {session.projectId === null ? 'scratch folder' : 'file checkpoints'} are
                    removed. This cannot be undone.
                  </AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                  <AlertDialogCancel>Cancel</AlertDialogCancel>
                  <AlertDialogAction variant="destructive" onClick={() => deleteSession(session.id)}>
                    Delete
                  </AlertDialogAction>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>
          </>
        ) : (
          <RowAction label="Wake" onClick={() => updateSession(session.id, { snoozedUntil: null })}>
            <SunIcon />
          </RowAction>
        )}
      </div>
    </div>
  )
})

type RowActionProps = { label: string; onClick: () => void; children: React.ReactNode }

const RowAction = ({ label, onClick, children }: RowActionProps) => (
  <button type="button" aria-label={label} title={label} onClick={onClick} className="icon-action">
    {children}
  </button>
)
