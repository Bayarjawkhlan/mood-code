import { Link, useNavigate, useParams } from '@tanstack/react-router'
import {
  AlarmClockIcon,
  CheckIcon,
  FolderIcon,
  Loader2Icon,
  MoreHorizontalIcon,
  PlusIcon,
  RotateCcwIcon,
  Trash2Icon
} from 'lucide-react'

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { useSettings } from '@/features/settings/store'
import { useWorkspace } from '@/features/workspace/store'
import type { Project, Session } from '@/features/workspace/types'
import { relativeTime, sessionBucket, SNOOZE_OPTIONS } from '@/features/workspace/utils'
import type { AgentKind } from '@/lib/ipc'
import { cn } from '@/lib/utils'

const AGENT_LABEL: Record<AgentKind, string> = { claude: 'Claude', codex: 'Codex' }

type SessionRowProps = { session: Session; now: number }

const SessionRow = ({ session, now }: SessionRowProps) => {
  const params = useParams({ strict: false })
  const isRunning = useWorkspace((state) => Boolean(state.runningRuns[session.id]))
  const updateSession = useWorkspace((state) => state.updateSession)
  const deleteSession = useWorkspace((state) => state.deleteSession)

  const bucket = sessionBucket(session, now)
  const isActive = params.sessionId === session.id
  return (
    <div
      className={cn(
        'group relative flex h-7 items-center rounded-md pr-1 pl-6 text-[13px] hover:bg-sidebar-accent has-data-[state=open]:bg-sidebar-accent',
        isActive && 'bg-sidebar-accent'
      )}
    >
      <Link to="/sessions/$sessionId" params={{ sessionId: session.id }} className="min-w-0 flex-1 truncate">
        {session.title}
      </Link>
      <span className="ml-2 flex shrink-0 items-center text-[11px] text-muted-foreground group-hover:hidden group-has-data-[state=open]:hidden">
        {isRunning ? <Loader2Icon className="size-3.5 animate-spin" /> : relativeTime(session.updatedAt, now)}
      </span>
      <div className="ml-1 hidden shrink-0 items-center gap-0.5 group-hover:flex has-data-[state=open]:flex">
        {bucket === 'settled' ? (
          <>
            <IconAction label="Restore" onClick={() => updateSession(session.id, { settledAt: null })}>
              <RotateCcwIcon />
            </IconAction>
            <IconAction label="Delete" onClick={() => deleteSession(session.id)}>
              <Trash2Icon />
            </IconAction>
          </>
        ) : (
          <>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button type="button" aria-label="Snooze" className="icon-action">
                  <AlarmClockIcon />
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="min-w-44">
                <DropdownMenuLabel>Snooze until</DropdownMenuLabel>
                {SNOOZE_OPTIONS.map((option) => (
                  <DropdownMenuItem
                    key={option.label}
                    onSelect={() => updateSession(session.id, { snoozedUntil: Date.now() + option.ms })}
                  >
                    {option.label}
                  </DropdownMenuItem>
                ))}
                {bucket === 'snoozed' ? (
                  <>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem onSelect={() => updateSession(session.id, { snoozedUntil: null })}>
                      Wake now
                    </DropdownMenuItem>
                  </>
                ) : null}
              </DropdownMenuContent>
            </DropdownMenu>
            <IconAction label="Settle" onClick={() => updateSession(session.id, { settledAt: Date.now() })}>
              <CheckIcon />
            </IconAction>
          </>
        )}
      </div>
    </div>
  )
}

type IconActionProps = { label: string; onClick: () => void; children: React.ReactNode }

const IconAction = ({ label, onClick, children }: IconActionProps) => (
  <button type="button" aria-label={label} title={label} onClick={onClick} className="icon-action">
    {children}
  </button>
)

type ProjectGroupProps = { project: Project; sessions: Array<Session>; now: number }

const ProjectGroup = ({ project, sessions, now }: ProjectGroupProps) => {
  const navigate = useNavigate()

  const defaultAgent = useSettings((state) => state.defaultAgent)
  const isActiveProject = useWorkspace((state) => state.activeProjectId === project.id)
  const createSession = useWorkspace((state) => state.createSession)
  const setActiveProject = useWorkspace((state) => state.setActiveProject)
  const removeProject = useWorkspace((state) => state.removeProject)

  const handleNewSession = (agent: AgentKind) => {
    const session = createSession(project.id, agent)
    void navigate({ to: '/sessions/$sessionId', params: { sessionId: session.id } })
  }

  return (
    <div className="flex flex-col">
      <div className="group flex h-7 items-center gap-1.5 rounded-md px-1.5 text-[13px] font-medium hover:bg-sidebar-accent">
        <button
          type="button"
          className="flex min-w-0 flex-1 items-center gap-1.5"
          title={project.path}
          onClick={() => setActiveProject(project.id)}
        >
          <FolderIcon className={cn('size-3.5 shrink-0', isActiveProject ? 'text-primary' : 'text-muted-foreground')} />
          <span className="truncate">{project.name}</span>
        </button>
        <div className="hidden items-center gap-0.5 group-hover:flex has-data-[state=open]:flex">
          <IconAction label={`New ${AGENT_LABEL[defaultAgent]} session`} onClick={() => handleNewSession(defaultAgent)}>
            <PlusIcon />
          </IconAction>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button type="button" aria-label="Project actions" className="icon-action">
                <MoreHorizontalIcon />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="min-w-44">
              <DropdownMenuItem onSelect={() => handleNewSession('claude')}>New Claude session</DropdownMenuItem>
              <DropdownMenuItem onSelect={() => handleNewSession('codex')}>New Codex session</DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem variant="destructive" onSelect={() => removeProject(project.id)}>
                Remove project
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>
      {sessions.map((session) => (
        <SessionRow key={session.id} session={session} now={now} />
      ))}
    </div>
  )
}

type SessionsViewProps = { now: number }

export const SessionsView = ({ now }: SessionsViewProps) => {
  const projects = useWorkspace((state) => state.projects)
  const sessions = useWorkspace((state) => state.sessions)
  const filter = useWorkspace((state) => state.sessionFilter)
  const search = useWorkspace((state) => state.search)

  const query = search.trim().toLowerCase()
  const visible = sessions
    .filter((session) => sessionBucket(session, now) === filter)
    .filter((session) => !query || session.title.toLowerCase().includes(query))
    .sort((a, b) => b.updatedAt - a.updatedAt)

  if (projects.length === 0) {
    return <p className="p-3 text-xs text-muted-foreground">Add a project folder to start a session.</p>
  }
  return (
    <div className="flex flex-col gap-2 p-1.5">
      {projects.map((project) => {
        const projectSessions = visible.filter((session) => session.projectId === project.id)
        if (filter !== 'active' && projectSessions.length === 0) return null
        return <ProjectGroup key={project.id} project={project} sessions={projectSessions} now={now} />
      })}
    </div>
  )
}
