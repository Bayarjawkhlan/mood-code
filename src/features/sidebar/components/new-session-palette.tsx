import { FolderPlusIcon } from 'lucide-react'
import { useRef } from 'react'

import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandShortcut
} from '@/components/ui/command'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Kbd } from '@/components/ui/kbd'
import { ProjectAvatar } from '@/features/workspace/components/project-avatar'
import { NO_PROJECT, PROJECT_SHORTCUT_COUNT } from '@/features/workspace/constants'
import { useWorkspace } from '@/features/workspace/store'
import type { ProjectChoice } from '@/features/workspace/types'
import { paletteProjects, pickProjectFolder } from '@/features/workspace/utils'

import { useNewSessionShortcuts, useStartDraft } from '../utils'

export const NewSessionPalette = () => {
  const isOpen = useWorkspace((state) => state.paletteOpen)
  const setOpen = useWorkspace((state) => state.setPaletteOpen)
  const projects = useWorkspace((state) => state.projects)

  const startDraft = useStartDraft()
  useNewSessionShortcuts()

  const hasChosenRef = useRef(false)

  const handleChoose = (choice: ProjectChoice) => {
    hasChosenRef.current = true
    startDraft(choice)
  }

  // Radix returns focus to the old trigger on close; after a choice it belongs in the start page composer.
  const handleCloseAutoFocus = (event: Event) => {
    if (!hasChosenRef.current) return
    hasChosenRef.current = false
    event.preventDefault()
    document.querySelector<HTMLTextAreaElement>('[data-composer-input]')?.focus()
  }

  const ordered = paletteProjects(projects)

  const handleKeyDown = (event: React.KeyboardEvent) => {
    if (!event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
    const digit = /^Digit([1-9])$/.exec(event.code)?.[1]
    const project = digit ? ordered[Number(digit) - 1] : undefined
    if (!project) return
    event.preventDefault()
    handleChoose(project.id)
  }

  const handleAddProject = async () => {
    setOpen(false)
    const project = await pickProjectFolder()
    if (project) startDraft(project.id)
  }

  return (
    <Dialog open={isOpen} onOpenChange={setOpen}>
      <DialogContent
        showCloseButton={false}
        onCloseAutoFocus={handleCloseAutoFocus}
        className="top-1/3 translate-y-0 overflow-hidden rounded-xl! p-0 sm:max-w-xl"
      >
        <DialogHeader className="sr-only">
          <DialogTitle>New session</DialogTitle>
          <DialogDescription>Pick the project the session works in</DialogDescription>
        </DialogHeader>
        <Command onKeyDown={handleKeyDown}>
          <CommandInput placeholder="New session in…" />
          <CommandList className="max-h-96">
            <CommandEmpty>No project matches.</CommandEmpty>
            {ordered.length > 0 ? (
              <CommandGroup heading="Projects">
                {ordered.map((project, index) => (
                  <CommandItem
                    key={project.id}
                    value={`${project.name} ${project.path} ${project.id}`}
                    onSelect={() => handleChoose(project.id)}
                    className="gap-2.5"
                  >
                    <ProjectAvatar project={project} size="md" />
                    <span className="shrink-0 font-medium">{project.name}</span>
                    <span className="min-w-0 truncate text-xs text-muted-foreground">{project.path}</span>
                    {index < PROJECT_SHORTCUT_COUNT ? <CommandShortcut>⌘{index + 1}</CommandShortcut> : null}
                  </CommandItem>
                ))}
              </CommandGroup>
            ) : null}
            <CommandGroup heading="Other">
              <CommandItem value="no project scratch" onSelect={() => handleChoose(NO_PROJECT)} className="gap-2.5">
                <ProjectAvatar project={null} size="md" />
                <span className="font-medium">No project</span>
                <span className="min-w-0 truncate text-xs text-muted-foreground">Runs in an empty scratch folder</span>
                <CommandShortcut>⌥⌘N</CommandShortcut>
              </CommandItem>
              <CommandItem value="add project folder" onSelect={() => void handleAddProject()} className="gap-2.5">
                <span className="flex size-5 items-center justify-center text-muted-foreground">
                  <FolderPlusIcon className="size-3.5" />
                </span>
                <span>Add project…</span>
              </CommandItem>
            </CommandGroup>
          </CommandList>
          <div className="flex items-center gap-3 border-t px-3 py-2 text-[11px] text-muted-foreground">
            <span className="flex items-center gap-1">
              <Kbd>↑</Kbd>
              <Kbd>↓</Kbd>
              to move
            </span>
            <span className="flex items-center gap-1">
              <Kbd>↵</Kbd>
              to start
            </span>
            <span className="flex items-center gap-1">
              <Kbd>esc</Kbd>
              to close
            </span>
          </div>
        </Command>
      </DialogContent>
    </Dialog>
  )
}
