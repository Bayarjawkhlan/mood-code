import { Trans, useLingui } from '@lingui/react/macro'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from '@/components/ui/command'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { baseName } from '@/features/files/paths'
import { IconTooltip } from '@/features/shortcuts/components/icon-button'
import type { GitBranches } from '@/lib/ipc'
import { CheckIcon, ChevronDownIcon, FolderGit2Icon, FolderIcon } from 'lucide-react'
import type { WorkspaceChoice } from '../types'
import { defaultBase } from '../utils'

type WorkspacePickerProps = {
  root: string
  branches: GitBranches | null
  value: WorkspaceChoice
  isCompact?: boolean
  onChange: (value: WorkspaceChoice) => void
}

export const WorkspacePicker = ({ root, branches, value, isCompact, onChange }: WorkspacePickerProps) => {
  const { t } = useLingui()

  const [isOpen, setIsOpen] = useState(false)

  const handleSelect = (next: WorkspaceChoice) => {
    setIsOpen(false)
    onChange(next)
  }

  const folder = baseName(root)
  // Without git there is nothing to branch from, so the button only names the folder.
  if (!branches) {
    return (
      <span className='flex min-w-0 items-center gap-1 pl-2 text-xs text-muted-foreground'>
        <FolderIcon className='size-3.5 shrink-0' />
        {isCompact ? null : <span className='truncate'>{folder}</span>}
      </span>
    )
  }

  const local = branches.branches.filter((branch) => !branch.isRemote)
  const fallbackBase = defaultBase(branches)
  const isWorktree = value.kind === 'worktree'
  const base = value.kind === 'worktree' ? value.base : null
  const name = base === null ? t`Current checkout` : t`New worktree from ${base}`
  const label = t`Works in: ${name}`
  const Icon = isWorktree ? FolderGit2Icon : FolderIcon
  const trigger = (
    <Button
      variant='ghost'
      size={isCompact ? 'icon-xs' : 'xs'}
      aria-label={label}
      className='max-w-56 min-w-0 text-muted-foreground hover:text-foreground'
    >
      <Icon />
      {isCompact ? null : (
        <>
          <span className='truncate'>{isWorktree ? name : folder}</span>
          <ChevronDownIcon className='opacity-60' />
        </>
      )}
    </Button>
  )

  return (
    <Popover open={isOpen} onOpenChange={setIsOpen}>
      <IconTooltip label={label} side='top'>
        <PopoverTrigger asChild>{trigger}</PopoverTrigger>
      </IconTooltip>
      <PopoverContent side='top' align='start' className='w-80 p-0'>
        <Command className='bg-transparent'>
          <CommandList>
            <CommandGroup heading={t`Work in`}>
              <CommandItem value='checkout' onSelect={() => handleSelect({ kind: 'checkout' })}>
                <FolderIcon />
                <span className='flex min-w-0 flex-1 flex-col'>
                  <span className='truncate'>
                    <Trans>Current checkout</Trans>
                  </span>
                  <span className='truncate text-xs text-muted-foreground'>{folder}</span>
                </span>
                {isWorktree ? null : <CheckIcon className='size-3.5' />}
              </CommandItem>
              <CommandItem
                value='worktree'
                disabled={fallbackBase === null}
                onSelect={() => fallbackBase && handleSelect({ kind: 'worktree', base: base ?? fallbackBase })}
              >
                <FolderGit2Icon />
                <span className='flex min-w-0 flex-1 flex-col'>
                  <span className='truncate'>
                    <Trans>New worktree</Trans>
                  </span>
                  <span className='truncate text-xs text-muted-foreground'>
                    <Trans>Its own checkout on a new branch, so other threads’ files stay apart</Trans>
                  </span>
                </span>
                {isWorktree ? <CheckIcon className='size-3.5' /> : null}
              </CommandItem>
            </CommandGroup>
          </CommandList>
        </Command>
        {isWorktree ? (
          <Command className='border-t bg-transparent'>
            <CommandInput placeholder={t`Base branch`} />
            <CommandList className='max-h-48'>
              <CommandEmpty>
                <Trans>No branch matches</Trans>
              </CommandEmpty>
              <CommandGroup heading={t`Branch from`}>
                {local.map((branch) => (
                  <CommandItem
                    key={branch.name}
                    value={branch.name}
                    onSelect={() => handleSelect({ kind: 'worktree', base: branch.name })}
                  >
                    <span className='min-w-0 flex-1 truncate font-mono text-xs'>{branch.name}</span>
                    {branch.name === base ? <CheckIcon className='size-3.5' /> : null}
                  </CommandItem>
                ))}
              </CommandGroup>
            </CommandList>
          </Command>
        ) : null}
      </PopoverContent>
    </Popover>
  )
}
