import { Trans, useLingui } from '@lingui/react/macro'
import { useState } from 'react'
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from '@/components/ui/command'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { baseName } from '@/features/files/paths'
import { useSettings } from '@/features/settings/store'
import type { GitBranches } from '@/lib/ipc'
import { CheckIcon } from 'lucide-react'
import type { WorkspaceChoice } from '../types'
import { branchPreview, defaultBase } from '../utils'

type CheckoutFieldProps = {
  root: string
  branches: GitBranches | null
  value: WorkspaceChoice
  prompt: string
  onChange: (value: WorkspaceChoice) => void
}

export const CheckoutField = ({ root, branches, value, prompt, onChange }: CheckoutFieldProps) => {
  const { t } = useLingui()

  const branchPrefix = useSettings((state) => state.worktreeBranchPrefix)

  const [isBaseOpen, setIsBaseOpen] = useState(false)

  const fallbackBase = branches ? defaultBase(branches) : null
  const base = value.kind === 'worktree' ? value.base : null

  const handleKindChange = (kind: string) => {
    if (kind === 'checkout') onChange({ kind: 'checkout' })
    else if (kind === 'worktree' && fallbackBase !== null) onChange({ kind: 'worktree', base: base ?? fallbackBase })
  }

  const handlePickBase = (name: string) => {
    setIsBaseOpen(false)
    onChange({ kind: 'worktree', base: name })
  }

  const local = branches?.branches.filter((branch) => !branch.isRemote) ?? []
  const current = branches?.current ?? null
  return (
    <div className='flex flex-col gap-1.5'>
      <ToggleGroup
        type='single'
        spacing={0}
        value={value.kind}
        onValueChange={handleKindChange}
        aria-label={t`Checkout`}
        className='grid w-full grid-cols-2 rounded border border-line'
      >
        <ToggleGroupItem
          value='checkout'
          className='h-8 rounded-none! border-r border-line text-[13px] text-fg2 data-[state=on]:bg-raise data-[state=on]:text-foreground'
        >
          <Trans>Current checkout</Trans>
        </ToggleGroupItem>
        <ToggleGroupItem
          value='worktree'
          disabled={fallbackBase === null}
          className='h-8 rounded-none! text-[13px] text-fg2 data-[state=on]:bg-raise data-[state=on]:text-foreground'
        >
          <Trans>New worktree</Trans>
        </ToggleGroupItem>
      </ToggleGroup>
      <div className='flex min-w-0 items-center gap-1 font-mono text-[11px] text-muted-foreground'>
        {base === null ? (
          <span className='truncate'>{current === null ? baseName(root) : `${baseName(root)} · ${current}`}</span>
        ) : (
          <>
            <span className='min-w-0 truncate'>{branchPreview(branchPrefix, prompt)}</span>
            <span aria-hidden>·</span>
            <Popover open={isBaseOpen} onOpenChange={setIsBaseOpen}>
              <PopoverTrigger asChild>
                <button
                  type='button'
                  aria-label={t`Base branch: ${base}`}
                  className='shrink-0 rounded-sm focus-ring hover:text-foreground'
                >
                  <Trans>from {base}</Trans>
                </button>
              </PopoverTrigger>
              <PopoverContent align='start' className='w-64 p-0'>
                <Command className='bg-transparent'>
                  <CommandInput placeholder={t`Base branch`} />
                  <CommandList className='max-h-48'>
                    <CommandEmpty>
                      <Trans>No branch matches</Trans>
                    </CommandEmpty>
                    <CommandGroup heading={t`Branch from`}>
                      {local.map((branch) => (
                        <CommandItem key={branch.name} value={branch.name} onSelect={() => handlePickBase(branch.name)}>
                          <span className='min-w-0 flex-1 truncate font-mono text-xs'>{branch.name}</span>
                          {branch.name === base ? <CheckIcon className='size-3.5' /> : null}
                        </CommandItem>
                      ))}
                    </CommandGroup>
                  </CommandList>
                </Command>
              </PopoverContent>
            </Popover>
          </>
        )}
      </div>
    </div>
  )
}
