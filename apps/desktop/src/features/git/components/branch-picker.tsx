import { Trans, useLingui } from '@lingui/react/macro'
import { useState } from 'react'
import type { FormEvent } from 'react'
import { Button } from '@/components/ui/button'
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from '@/components/ui/command'
import { Input } from '@/components/ui/input'
import { IconTooltip } from '@/features/shortcuts/components/icon-button'
import type { GitBranch } from '@/lib/ipc'
import { ArrowLeftIcon, CheckIcon, CloudIcon, GitBranchIcon, GitBranchPlusIcon } from 'lucide-react'
import { useGit } from '../store'
import { checkoutBranch, createBranch, localName } from '../utils'

type BranchPickerProps = { root: string; onDone: () => void }

export const BranchPicker = ({ root, onDone }: BranchPickerProps) => {
  const { t } = useLingui()
  const branches = useGit((state) => state.branches)
  const busy = useGit((state) => state.busy)

  const [search, setSearch] = useState('')
  const [newName, setNewName] = useState<string | null>(null)

  const handleCheckout = (branch: GitBranch) => {
    onDone()
    void checkoutBranch(root, branch)
  }

  const handleCreate = (event: FormEvent) => {
    event.preventDefault()
    const name = newName?.trim() ?? ''
    if (!name) return
    onDone()
    void createBranch(root, name)
  }

  const base = branches?.current ?? 'HEAD'
  if (newName !== null) {
    return (
      <form onSubmit={handleCreate} className='flex flex-col gap-2 p-1'>
        <div className='flex items-center gap-1.5 text-xs font-medium'>
          <IconTooltip label={t`Back to branches`}>
            <Button
              type='button'
              variant='ghost'
              size='icon-xs'
              aria-label={t`Back to branches`}
              onClick={() => setNewName(null)}
            >
              <ArrowLeftIcon />
            </Button>
          </IconTooltip>
          <Trans>New branch from {base}</Trans>
        </div>
        <Input
          autoFocus
          value={newName}
          onChange={(event) => setNewName(event.target.value)}
          placeholder='feat/my-change'
          aria-label={t`Branch name`}
          className='h-8'
        />
        <Button type='submit' size='sm' disabled={!newName.trim() || busy !== null}>
          <GitBranchPlusIcon />
          <Trans>Create and switch</Trans>
        </Button>
      </form>
    )
  }

  const current = branches?.current ?? null
  const local = branches?.branches.filter((branch) => !branch.isRemote) ?? []
  const localNames = new Set(local.map((branch) => branch.name))
  // A remote branch that already has a local twin adds nothing to the list.
  const remote = branches?.branches.filter((branch) => branch.isRemote && !localNames.has(localName(branch))) ?? []
  return (
    <Command className='bg-transparent'>
      <CommandInput autoFocus value={search} onValueChange={setSearch} placeholder={t`Search branches`} />
      <CommandList className='max-h-72'>
        <CommandEmpty>
          <Trans>No branch matches.</Trans>
        </CommandEmpty>
        <CommandGroup>
          <CommandItem value={`create ${search}`} onSelect={() => setNewName(search)}>
            <GitBranchPlusIcon />
            {search ? t`Create branch "${search}"` : t`Create branch…`}
          </CommandItem>
        </CommandGroup>
        {local.length > 0 ? (
          <CommandGroup heading={t`Local`}>
            {local.map((branch) => (
              <CommandItem
                key={branch.name}
                value={branch.name}
                disabled={busy !== null}
                onSelect={() => (branch.name === current ? onDone() : handleCheckout(branch))}
              >
                <GitBranchIcon />
                <span className='min-w-0 flex-1 truncate'>{branch.name}</span>
                {branch.ahead > 0 || branch.behind > 0 ? (
                  <span className='shrink-0 font-mono text-[10px] text-muted-foreground tabular-nums'>
                    {branch.ahead > 0 ? `↑${branch.ahead}` : ''}
                    {branch.behind > 0 ? ` ↓${branch.behind}` : ''}
                  </span>
                ) : null}
                {branch.name === current ? <CheckIcon className='text-foreground' /> : null}
              </CommandItem>
            ))}
          </CommandGroup>
        ) : null}
        {remote.length > 0 ? (
          <CommandGroup heading={t`Remote`}>
            {remote.map((branch) => (
              <CommandItem
                key={branch.name}
                value={branch.name}
                disabled={busy !== null}
                onSelect={() => handleCheckout(branch)}
              >
                <CloudIcon />
                <span className='min-w-0 flex-1 truncate'>{branch.name}</span>
              </CommandItem>
            ))}
          </CommandGroup>
        ) : null}
      </CommandList>
    </Command>
  )
}
