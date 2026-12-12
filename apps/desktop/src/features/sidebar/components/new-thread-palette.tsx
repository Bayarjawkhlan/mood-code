import { Trans, useLingui } from '@lingui/react/macro'
import { useLayoutEffect, useRef } from 'react'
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
import { useEnvironments } from '@/features/environments/store'
import { isConnected, remoteProjectGroups } from '@/features/environments/utils'
import { NEW_THREAD_PROJECT } from '@/features/settings/constants'
import { useSettings } from '@/features/settings/store'
import { useCommandKeys } from '@/features/shortcuts/store'
import { formatCombo } from '@/features/shortcuts/utils'
import { ProjectAvatar } from '@/features/workspace/components/project-avatar'
import { NO_PROJECT, PROJECT_SHORTCUT_COUNT } from '@/features/workspace/constants'
import { useWorkspace } from '@/features/workspace/store'
import type { ProjectChoice } from '@/features/workspace/types'
import { localProjects, paletteProjects, pickProjectFolder, useDefaultThreadProject } from '@/features/workspace/utils'
import { cn } from '@/lib/utils'
import { PlusIcon } from 'lucide-react'
import { projectItemValue, useStartDraft } from '../utils'

const NO_PROJECT_VALUE = 'no project scratch'

export const NewThreadPalette = () => {
  const { t } = useLingui()
  const isOpen = useWorkspace((state) => state.paletteOpen)
  const setOpen = useWorkspace((state) => state.setPaletteOpen)
  const projects = useWorkspace((state) => state.projects)
  const environments = useEnvironments((state) => state.environments)
  const defaultProject = useDefaultThreadProject()
  const isNoProjectDefault = useSettings((state) => state.newThreadProject === NEW_THREAD_PROJECT.none)
  const noProjectKeys = useCommandKeys('thread.newWithoutProject')

  const startDraft = useStartDraft()

  const returnFocusRef = useRef<HTMLElement | null>(null)
  const wasDismissedRef = useRef(false)

  // Radix sets aria-hidden on the page before it moves focus into the palette, so the focused element is let go first.
  useLayoutEffect(() => {
    if (!isOpen) return
    const active = document.activeElement
    returnFocusRef.current = active instanceof HTMLElement && active !== document.body ? active : null
    returnFocusRef.current?.blur()
    wasDismissedRef.current = false
  }, [isOpen])

  const handleOpenChange = (open: boolean) => {
    if (!open) wasDismissedRef.current = true
    setOpen(open)
  }

  const handleChoose = (choice: ProjectChoice) => startDraft(choice)

  // The palette has no Radix trigger to return focus to: a dismissal goes back where it was, a choice to the composer.
  const handleCloseAutoFocus = (event: Event) => {
    event.preventDefault()
    const target = wasDismissedRef.current
      ? returnFocusRef.current
      : document.querySelector<HTMLElement>('[data-composer-input]')
    target?.focus()
  }

  const ordered = paletteProjects(localProjects(projects))
  const pinned = ordered.filter((project) => project.pinned)
  const projectGroups = [
    { key: 'pinned', heading: t`Pinned`, projects: pinned },
    { key: 'others', heading: pinned.length > 0 ? t`Others` : t`Projects`, projects: ordered.filter((p) => !p.pinned) }
  ].filter((group) => group.projects.length > 0)
  const remoteGroups = remoteProjectGroups(projects, environments)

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
    <Dialog open={isOpen} onOpenChange={handleOpenChange}>
      <DialogContent
        showCloseButton={false}
        onCloseAutoFocus={handleCloseAutoFocus}
        className='top-1/3 translate-y-0 overflow-hidden p-0 sm:max-w-xl'
      >
        <DialogHeader className='sr-only'>
          <DialogTitle>
            <Trans>New thread</Trans>
          </DialogTitle>
          <DialogDescription>
            <Trans>Pick the project the thread works in</Trans>
          </DialogDescription>
        </DialogHeader>
        <Command
          defaultValue={
            defaultProject ? projectItemValue(defaultProject) : isNoProjectDefault ? NO_PROJECT_VALUE : undefined
          }
          onKeyDown={handleKeyDown}
          className='[&_[cmdk-group-heading]]:label'
        >
          <div className='flex items-center gap-2 border-b border-line px-4 py-2.5'>
            <span className='label text-fg2'>
              <Trans>New thread</Trans>
            </span>
            <span className='font-mono text-[10.5px] text-muted-foreground'>⌘N</span>
            <span className='ml-auto font-mono text-[11px] text-muted-foreground'>
              <Trans>Esc to close</Trans>
            </span>
          </div>
          <CommandInput placeholder={t`Filter projects`} />
          <CommandList className='max-h-96'>
            <CommandEmpty>
              <Trans>No project matches.</Trans>
            </CommandEmpty>
            {projectGroups.map((group) => (
              <CommandGroup key={group.key} heading={group.heading}>
                {group.projects.map((project) => {
                  const index = ordered.indexOf(project)
                  return (
                    <CommandItem
                      key={project.id}
                      value={projectItemValue(project)}
                      onSelect={() => handleChoose(project.id)}
                      className='gap-2.5'
                    >
                      <ProjectAvatar project={project} size='sm' />
                      <span className='shrink-0'>{project.name}</span>
                      <span className='min-w-0 truncate font-mono text-[11px] text-muted-foreground'>
                        {project.path}
                      </span>
                      {index < PROJECT_SHORTCUT_COUNT ? (
                        <CommandShortcut className='font-mono'>⌘{index + 1}</CommandShortcut>
                      ) : null}
                    </CommandItem>
                  )
                })}
              </CommandGroup>
            ))}
            {remoteGroups.map(({ environment, projects: group }) => (
              <CommandGroup key={environment.id} heading={environment.name}>
                {group.map((project) => (
                  <CommandItem
                    key={project.id}
                    value={`${projectItemValue(project)} ${environment.name}`}
                    onSelect={() => handleChoose(project.id)}
                    className={cn('gap-2.5', !isConnected(environment.status) && 'opacity-60')}
                  >
                    <ProjectAvatar project={project} size='sm' />
                    <span className='shrink-0'>{project.name}</span>
                    <span className='min-w-0 truncate font-mono text-[11px] text-muted-foreground'>
                      {environment.name} · {project.remotePath ?? project.path}
                    </span>
                  </CommandItem>
                ))}
              </CommandGroup>
            ))}
            <CommandGroup forceMount>
              <CommandItem
                value={NO_PROJECT_VALUE}
                keywords={[t`No project`]}
                onSelect={() => handleChoose(NO_PROJECT)}
                className='gap-2.5'
              >
                <ProjectAvatar project={null} size='sm' />
                <span>
                  <Trans>No project</Trans>
                </span>
                <span className='min-w-0 truncate font-mono text-[11px] text-muted-foreground'>
                  <Trans>scratch folder</Trans>
                </span>
                {noProjectKeys ? (
                  <CommandShortcut className='font-mono'>{formatCombo(noProjectKeys)}</CommandShortcut>
                ) : null}
              </CommandItem>
              <CommandItem
                value='add project folder'
                keywords={[t`Add project…`]}
                onSelect={() => void handleAddProject()}
                className='gap-2.5'
              >
                <span className='flex size-4 items-center justify-center text-muted-foreground'>
                  <PlusIcon className='size-3.5' />
                </span>
                <span>
                  <Trans>Add a project folder…</Trans>
                </span>
              </CommandItem>
            </CommandGroup>
          </CommandList>
          <div className='-mx-1 -mb-1 flex items-center gap-3 border-t border-line px-4 py-2 font-mono text-[11px] text-muted-foreground'>
            <span className='flex items-center gap-1'>
              <Kbd>↑</Kbd>
              <Kbd>↓</Kbd>
              <Trans>to move</Trans>
            </span>
            <span className='flex items-center gap-1'>
              <Kbd>↵</Kbd>
              <Trans>to start</Trans>
            </span>
            <span className='flex items-center gap-1'>
              <Kbd>esc</Kbd>
              <Trans>to close</Trans>
            </span>
          </div>
        </Command>
      </DialogContent>
    </Dialog>
  )
}
