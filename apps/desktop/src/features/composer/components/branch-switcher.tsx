import { Trans, useLingui } from '@lingui/react/macro'
import { useShallow } from 'zustand/react/shallow'
import { useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from '@/components/ui/command'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useGit } from '@/features/git/store'
import { checkoutBranch, createBranch } from '@/features/git/utils'
import { IconTooltip } from '@/features/shortcuts/components/icon-button'
import { useWorkspace } from '@/features/workspace/store'
import { hiddenBranches } from '@/features/worktrees/targets'
import { ipc } from '@/lib/ipc'
import type { GitBranch, GitBranches } from '@/lib/ipc'
import { CheckIcon, ChevronDownIcon, GitBranchIcon, GitBranchPlusIcon } from 'lucide-react'

type BranchSwitcherProps = { root: string; isBusy: boolean; isCompact?: boolean }

export const BranchSwitcher = ({ root, isBusy, isCompact }: BranchSwitcherProps) => {
  const { t } = useLingui()

  const gitTabBranch = useGit((state) => state.status?.branch ?? null)
  const busy = useGit((state) => state.busy)
  const hidden = useWorkspace(useShallow((state) => hiddenBranches(state.threads)))

  const [branches, setBranches] = useState<GitBranches | null>(null)
  const [isOpen, setIsOpen] = useState(false)
  const [search, setSearch] = useState('')
  const [reloads, setReloads] = useState(0)

  // A failed read means the folder is not a git repository, which hides the picker.
  useEffect(() => {
    let isCurrent = true
    ipc
      .gitBranches(root)
      .then((next) => {
        if (isCurrent) setBranches(next)
      })
      .catch(() => {
        if (isCurrent) setBranches(null)
      })
    return () => {
      isCurrent = false
    }
  }, [root, gitTabBranch, isBusy, isOpen, reloads])

  const handleOpenChange = (open: boolean) => {
    setIsOpen(open)
    if (!open) setSearch('')
  }

  const handleCheckout = async (branch: GitBranch) => {
    handleOpenChange(false)
    await checkoutBranch(root, branch)
    setReloads((count) => count + 1)
  }

  const handleCreate = async (name: string) => {
    handleOpenChange(false)
    await createBranch(root, name)
    setReloads((count) => count + 1)
  }

  if (!branches) return null

  const local = branches.branches.filter((branch) => !branch.isRemote)
  const listed = local.filter((branch) => branch.isCurrent || !hidden.has(branch.name))
  const name = search.trim()
  const canCreate = name !== '' && !local.some((branch) => branch.name === name)
  const branchName = branches.current ?? t`detached HEAD`
  const label = t`Branch: ${branchName}`
  const trigger = (
    <Button
      variant='ghost'
      size={isCompact ? 'icon-xs' : 'xs'}
      disabled={isBusy || busy !== null}
      aria-label={label}
      className='max-w-56 min-w-0 text-muted-foreground hover:text-foreground'
    >
      <GitBranchIcon />
      {isCompact ? null : (
        <>
          <span className='truncate'>{branches.current ?? t`Detached HEAD`}</span>
          <ChevronDownIcon className='opacity-60' />
        </>
      )}
    </Button>
  )
  if (isBusy) {
    return (
      <Tooltip>
        <TooltipTrigger asChild>
          <span tabIndex={0} className='inline-flex rounded-md focus-ring'>
            {trigger}
          </span>
        </TooltipTrigger>
        <TooltipContent side='top'>
          <Trans>Switch branches when the threads running in this folder finish</Trans>
        </TooltipContent>
      </Tooltip>
    )
  }

  return (
    <Popover open={isOpen} onOpenChange={handleOpenChange}>
      {isCompact ? (
        <IconTooltip label={label} side='top'>
          <PopoverTrigger asChild>{trigger}</PopoverTrigger>
        </IconTooltip>
      ) : (
        <PopoverTrigger asChild>{trigger}</PopoverTrigger>
      )}
      <PopoverContent side='top' align='end' className='w-72 p-0'>
        <Command className='bg-transparent'>
          <CommandInput autoFocus value={search} onValueChange={setSearch} placeholder={t`Search or create a branch`} />
          <CommandList className='max-h-72'>
            <CommandEmpty>
              <Trans>No branch matches.</Trans>
            </CommandEmpty>
            {canCreate ? (
              <CommandGroup>
                <CommandItem value={`create ${name}`} onSelect={() => void handleCreate(name)}>
                  <GitBranchPlusIcon />
                  <span className='min-w-0 flex-1 truncate'>
                    <Trans>Create branch {name}</Trans>
                  </span>
                </CommandItem>
              </CommandGroup>
            ) : null}
            <CommandGroup heading={t`Local`}>
              {listed.map((branch) => {
                const isCurrent = branch.name === branches.current
                return (
                  <CommandItem
                    key={branch.name}
                    value={branch.name}
                    onSelect={() => (isCurrent ? handleOpenChange(false) : void handleCheckout(branch))}
                  >
                    <GitBranchIcon />
                    <span className='min-w-0 flex-1 truncate'>{branch.name}</span>
                    {isCurrent ? (
                      <span className='flex shrink-0 items-center gap-1 text-xs text-muted-foreground'>
                        <CheckIcon className='size-3' />
                        <Trans>current</Trans>
                      </span>
                    ) : null}
                  </CommandItem>
                )
              })}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  )
}
