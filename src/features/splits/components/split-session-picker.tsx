import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from '@/components/ui/command'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { AgentLogo } from '@/features/sessions/components/agent-logo'
import { ProjectAvatar } from '@/features/workspace/components/project-avatar'
import { useWorkspace } from '@/features/workspace/store'
import type { Project, Session } from '@/features/workspace/types'
import { listOrderAt, paletteProjects } from '@/features/workspace/utils'

import { MAX_SPLITS } from '../constants'
import { useSplits } from '../store'

type Group = { key: string; project: Project | null; sessions: Array<Session> }

const groupByProject = (sessions: Array<Session>, projects: Array<Project>): Array<Group> => {
  const byProject = (projectId: string | null) =>
    sessions.filter((session) => session.projectId === projectId).sort((a, b) => listOrderAt(b) - listOrderAt(a))
  const groups = paletteProjects(projects).map((project) => ({
    key: project.id,
    project,
    sessions: byProject(project.id)
  }))
  return [...groups, { key: 'no-project', project: null, sessions: byProject(null) }].filter(
    (group) => group.sessions.length > 0
  )
}

export const SplitSessionPicker = () => {
  const isOpen = useSplits((state) => state.isPickerOpen)
  const setOpen = useSplits((state) => state.setPickerOpen)
  const openInSplit = useSplits((state) => state.openInSplit)
  const shownKey = useSplits((state) => state.splits.map((split) => split.sessionId).join())
  const sessions = useWorkspace((state) => state.sessions)
  const projects = useWorkspace((state) => state.projects)

  const shown = new Set(shownKey.split(','))
  const candidates = sessions.filter(
    (session) => session.settledAt === null && session.archivedAt === null && !shown.has(session.id)
  )
  const groups = groupByProject(candidates, projects)

  const handleChoose = (sessionId: string) => {
    setOpen(false)
    if (useSplits.getState().splits.length < MAX_SPLITS) openInSplit(sessionId)
  }

  return (
    <Dialog open={isOpen} onOpenChange={setOpen}>
      <DialogContent
        showCloseButton={false}
        className="top-1/3 translate-y-0 overflow-hidden rounded-[16px]! p-0 sm:max-w-xl"
      >
        <DialogHeader className="sr-only">
          <DialogTitle>Open session in split</DialogTitle>
          <DialogDescription>Pick a session from any project to show next to this one</DialogDescription>
        </DialogHeader>
        <Command className="rounded-[16px]!">
          <CommandInput placeholder="Open in split…" />
          <CommandList className="max-h-96">
            <CommandEmpty>No session matches.</CommandEmpty>
            {groups.map((group) => (
              <CommandGroup key={group.key} heading={group.project?.name ?? 'No project'}>
                {group.sessions.map((session) => (
                  <CommandItem
                    key={session.id}
                    value={`${session.title} ${group.project?.name ?? 'No project'} ${session.id}`}
                    onSelect={() => handleChoose(session.id)}
                    className="gap-2.5"
                  >
                    <ProjectAvatar project={group.project} size="md" />
                    <span className="min-w-0 flex-1 truncate">{session.title}</span>
                    <AgentLogo agent={session.agent} className="size-3.5 shrink-0 text-muted-foreground" />
                  </CommandItem>
                ))}
              </CommandGroup>
            ))}
          </CommandList>
        </Command>
      </DialogContent>
    </Dialog>
  )
}
