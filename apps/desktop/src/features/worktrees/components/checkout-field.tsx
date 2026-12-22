import { Trans, useLingui } from '@lingui/react/macro'
import { useShallow } from 'zustand/react/shallow'
import { useState } from 'react'
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from '@/components/ui/command'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { baseName } from '@/features/files/paths'
import { useSettings } from '@/features/settings/store'
import { useWorkspace } from '@/features/workspace/store'
import type { GitBranches } from '@/lib/ipc'
import { cn } from '@/lib/utils'
import { CheckIcon, ChevronDownIcon } from 'lucide-react'
import { existingWorktrees } from '../targets'
import type { WorkspaceChoice } from '../types'
import { branchPreview, defaultBase } from '../utils'

const segment =
  'h-8 min-w-0 rounded-none! border-line px-2 text-[13px] text-fg2 not-last:border-r data-[state=on]:bg-raise data-[state=on]:text-foreground'

type CheckoutFieldProps = {
  projectId: string
  root: string
  branches: GitBranches | null
  value: WorkspaceChoice
  prompt: string
  onChange: (value: WorkspaceChoice) => void
}

export const CheckoutField = ({ projectId, root, branches, value, prompt, onChange }: CheckoutFieldProps) => {
  const { t } = useLingui()

  const branchPrefix = useSettings((state) => state.worktreeBranchPrefix)
  const worktrees = useWorkspace(useShallow((state) => existingWorktrees(state.threads, projectId)))

  const fallbackBase = branches ? defaultBase(branches) : null
  const base = value.kind === 'worktree' ? value.base : null

  const handleKindChange = (kind: string) => {
    if (kind === 'checkout') onChange({ kind: 'checkout' })
    else if (kind === 'worktree' && fallbackBase !== null) onChange({ kind: 'worktree', base: base ?? fallbackBase })
    else if (kind === 'existing' && worktrees[0]) onChange({ kind: 'existing', worktree: worktrees[0] })
  }

  const handlePickWorktree = (path: string) => {
    const worktree = worktrees.find((candidate) => candidate.path === path)
    if (worktree) onChange({ kind: 'existing', worktree })
  }

  const local = branches?.branches.filter((branch) => !branch.isRemote) ?? []
  const current = branches?.current ?? null
  const existingBranch = value.kind === 'existing' ? value.worktree.branch : ''
  const hasExisting = worktrees.length > 0 || value.kind === 'existing'
  return (
    <div className='flex flex-col gap-1.5'>
      <ToggleGroup
        type='single'
        spacing={0}
        value={value.kind}
        onValueChange={handleKindChange}
        aria-label={t`Checkout`}
        className={cn(
          'grid w-full rounded border border-line',
          hasExisting ? 'grid-cols-[auto_auto_auto]' : 'grid-cols-2'
        )}
      >
        <ToggleGroupItem value='checkout' className={segment}>
          <Trans>Current checkout</Trans>
        </ToggleGroupItem>
        <ToggleGroupItem value='worktree' disabled={fallbackBase === null} className={segment}>
          <Trans>New worktree</Trans>
        </ToggleGroupItem>
        {hasExisting ? (
          <ToggleGroupItem value='existing' className={segment}>
            <Trans>Existing</Trans>
          </ToggleGroupItem>
        ) : null}
      </ToggleGroup>
      <div className='flex min-w-0 items-center gap-1 font-mono text-[11px] text-muted-foreground'>
        {value.kind === 'existing' ? (
          <PickerPopover
            label={t`Worktree: ${existingBranch}`}
            placeholder={t`Worktree`}
            empty={t`No worktree matches`}
            heading={t`Worktrees of this project`}
            options={worktrees.map((worktree) => ({ id: worktree.path, name: worktree.branch }))}
            selected={value.worktree.path}
            onPick={handlePickWorktree}
            className='min-w-0'
          >
            {existingBranch}
          </PickerPopover>
        ) : base === null ? (
          <span className='truncate'>{current === null ? baseName(root) : `${baseName(root)} · ${current}`}</span>
        ) : (
          <>
            <span className='min-w-0 truncate'>{branchPreview(branchPrefix, prompt)}</span>
            <span aria-hidden>·</span>
            <PickerPopover
              label={t`Base branch: ${base}`}
              placeholder={t`Base branch`}
              empty={t`No branch matches`}
              heading={t`Branch from`}
              options={local.map((branch) => ({ id: branch.name, name: branch.name }))}
              selected={base}
              onPick={(name) => onChange({ kind: 'worktree', base: name })}
              className='shrink-0'
            >
              <Trans>from {base}</Trans>
            </PickerPopover>
          </>
        )}
      </div>
    </div>
  )
}

type PickerPopoverProps = {
  label: string
  placeholder: string
  empty: string
  heading: string
  options: Array<{ id: string; name: string }>
  selected: string
  onPick: (id: string) => void
  className?: string
  children: React.ReactNode
}

const PickerPopover = ({
  label,
  placeholder,
  empty,
  heading,
  options,
  selected,
  onPick,
  className,
  children
}: PickerPopoverProps) => {
  const [isOpen, setIsOpen] = useState(false)

  const handlePick = (id: string) => {
    setIsOpen(false)
    onPick(id)
  }

  return (
    <Popover open={isOpen} onOpenChange={setIsOpen}>
      <PopoverTrigger asChild>
        <button
          type='button'
          aria-label={label}
          className={cn('flex items-center gap-1 rounded-sm focus-ring hover:text-foreground', className)}
        >
          <span className='min-w-0 truncate'>{children}</span>
          <ChevronDownIcon aria-hidden className='size-3 shrink-0' />
        </button>
      </PopoverTrigger>
      <PopoverContent align='start' className='w-72 p-0'>
        <Command className='bg-transparent'>
          <CommandInput placeholder={placeholder} />
          <CommandList className='max-h-48'>
            <CommandEmpty>{empty}</CommandEmpty>
            <CommandGroup heading={heading}>
              {options.map((option) => (
                <CommandItem
                  key={option.id}
                  value={option.id}
                  keywords={[option.name]}
                  onSelect={() => handlePick(option.id)}
                >
                  <span className='min-w-0 flex-1 truncate font-mono text-xs'>{option.name}</span>
                  {option.id === selected ? <CheckIcon className='size-3.5' /> : null}
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  )
}
