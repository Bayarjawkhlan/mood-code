import { Trans, useLingui } from '@lingui/react/macro'
import { useNavigate } from '@tanstack/react-router'
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from '@/components/ui/command'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { isOnBotPage } from '@/features/bots/chats'
import { AgentLogo } from '@/features/threads/components/agent-logo'
import { ProjectAvatar } from '@/features/workspace/components/project-avatar'
import { useWorkspace } from '@/features/workspace/store'
import type { Project, Thread } from '@/features/workspace/types'
import { listOrderAt, paletteProjects } from '@/features/workspace/utils'
import { useSplits } from '../store'
import { hasRoomForSplit, notEnoughRoom } from '../utils'

type Group = { key: string; project: Project | null; threads: Array<Thread> }

const groupByProject = (threads: Array<Thread>, projects: Array<Project>): Array<Group> => {
  const byProject = (projectId: string | null) =>
    threads.filter((thread) => thread.projectId === projectId).sort((a, b) => listOrderAt(b) - listOrderAt(a))
  const groups = paletteProjects(projects).map((project) => ({
    key: project.id,
    project,
    threads: byProject(project.id)
  }))
  return [...groups, { key: 'no-project', project: null, threads: byProject(null) }].filter(
    (group) => group.threads.length > 0
  )
}

export const SplitThreadPicker = () => {
  const { t } = useLingui()
  const navigate = useNavigate()

  const isOpen = useSplits((state) => state.isPickerOpen)
  const setOpen = useSplits((state) => state.setPickerOpen)
  const openInSplit = useSplits((state) => state.openInSplit)
  const shownKey = useSplits((state) => state.splits.map((split) => split.threadId).join())
  const threads = useWorkspace((state) => state.threads)
  const projects = useWorkspace((state) => state.projects)

  const shown = new Set(shownKey.split(','))
  const candidates = threads.filter(
    (thread) =>
      thread.schedule === undefined &&
      thread.helper === undefined &&
      !isOnBotPage(thread) &&
      thread.settledAt === null &&
      thread.archivedAt === null &&
      !shown.has(thread.id)
  )
  const groups = groupByProject(candidates, projects)

  const noProject = t`No project`

  const handleChoose = (threadId: string) => {
    setOpen(false)
    if (!hasRoomForSplit()) {
      notEnoughRoom()
      return
    }
    openInSplit(threadId)
    // From a full page or the empty Threads page the splits are not on screen until the URL names the thread.
    void navigate({ to: '/threads/$threadId', params: { threadId } })
  }

  return (
    <Dialog open={isOpen} onOpenChange={setOpen}>
      <DialogContent
        showCloseButton={false}
        className='top-1/3 translate-y-0 overflow-hidden rounded-[16px]! p-0 sm:max-w-xl'
      >
        <DialogHeader className='sr-only'>
          <DialogTitle>
            <Trans>Open thread in split</Trans>
          </DialogTitle>
          <DialogDescription>
            <Trans>Pick a thread from any project to show next to this one</Trans>
          </DialogDescription>
        </DialogHeader>
        <Command className='rounded-[16px]!'>
          <CommandInput placeholder={t`Open in split…`} />
          <CommandList className='max-h-96'>
            <CommandEmpty>
              <Trans>No thread matches.</Trans>
            </CommandEmpty>
            {groups.map((group) => (
              <CommandGroup key={group.key} heading={group.project?.name ?? t`No project`}>
                {group.threads.map((thread) => (
                  <CommandItem
                    key={thread.id}
                    value={`${thread.title} ${group.project?.name ?? noProject} ${thread.id}`}
                    onSelect={() => handleChoose(thread.id)}
                    className='gap-2.5'
                  >
                    <ProjectAvatar project={group.project} size='md' />
                    <span className='min-w-0 flex-1 truncate'>{thread.title}</span>
                    <AgentLogo agent={thread.agent} className='size-3.5 shrink-0 text-muted-foreground' />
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
