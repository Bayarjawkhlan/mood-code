import { Trans, useLingui } from '@lingui/react/macro'
import { useShallow } from 'zustand/react/shallow'
import { useState } from 'react'
import type { FormEvent } from 'react'
import { Button } from '@/components/ui/button'
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from '@/components/ui/command'
import { Input } from '@/components/ui/input'
import { IconTooltip } from '@/features/shortcuts/components/icon-button'
import { useWorkspace } from '@/features/workspace/store'
import { hiddenBranches } from '@/features/worktrees/targets'
import type { GitBranch } from '@/lib/ipc'
import { ArrowLeftIcon, CheckIcon, CloudIcon, GitBranchPlusIcon } from 'lucide-react'
import { branchPlace } from '../branches'
import { useGit } from '../store'
import type { BranchPlace } from '../types'
import { checkoutBranch, createBranch, localName } from '../utils'

type BranchPickerProps = { root: string; projectFolder: string | null; isWorktree: boolean; onDone: () => void }

export const BranchPicker = ({ root, projectFolder, isWorktree, onDone }: BranchPickerProps) => {
  const { t } = useLingui()
  const branches = useGit((state) => state.branches)
  const busy = useGit((state) => state.busy)
  const hidden = useWorkspace(useShallow((state) => hiddenBranches(state.threads)))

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
  const local =
    branches?.branches.filter((branch) => !branch.isRemote && (branch.isCurrent || !hidden.has(branch.name))) ?? []
  const localNames = new Set(local.map((branch) => branch.name))
  // A remote branch that already has a local twin adds nothing to the list.
  const remote = branches?.branches.filter((branch) => branch.isRemote && !localNames.has(localName(branch))) ?? []
  const places = new Map(local.map((branch) => [branch.name, branchPlace(branch, projectFolder)]))
  const hasElsewhere = [...places.values()].some((place) => place === 'projectFolder' || place === 'otherWorktree')
  const placeNote = (place: BranchPlace) => {
    switch (place) {
      case 'here':
        return isWorktree ? t`this worktree` : null
      case 'projectFolder':
        return t`in the project folder`
      case 'otherWorktree':
        return t`in another worktree`
      case null:
        return null
    }
  }
  return (
    <Command className='bg-transparent'>
      <CommandInput autoFocus value={search} onValueChange={setSearch} placeholder={t`Search branches`} />
      <CommandList className='max-h-80'>
        <CommandEmpty>
          <Trans>No branch matches.</Trans>
        </CommandEmpty>
        {local.length > 0 ? (
          <CommandGroup heading={t`Local`}>
            {local.map((branch) => {
              const place = places.get(branch.name) ?? null
              const isElsewhere = place === 'projectFolder' || place === 'otherWorktree'
              const note = placeNote(place)
              return (
                <CommandItem
                  key={branch.name}
                  value={branch.name}
                  disabled={busy !== null || isElsewhere}
                  onSelect={() => (branch.name === current ? onDone() : handleCheckout(branch))}
                >
                  {branch.name === current ? <CheckIcon className='text-foreground' /> : <span className='size-4' />}
                  <span className='min-w-0 truncate font-mono text-[12px]'>{branch.name}</span>
                  <span className='flex-1' />
                  {branch.ahead > 0 || branch.behind > 0 ? (
                    <span className='shrink-0 font-mono text-[10px] text-muted-foreground tabular-nums'>
                      {branch.ahead > 0 ? `↑${branch.ahead}` : ''}
                      {branch.behind > 0 ? ` ↓${branch.behind}` : ''}
                    </span>
                  ) : null}
                  {note ? (
                    <span className='min-w-10 shrink-[3] truncate text-[11px] text-muted-foreground'>{note}</span>
                  ) : null}
                </CommandItem>
              )
            })}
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
                <span className='min-w-0 flex-1 truncate font-mono text-[12px]'>{branch.name}</span>
              </CommandItem>
            ))}
          </CommandGroup>
        ) : null}
        <CommandGroup forceMount className='border-t border-line'>
          <CommandItem value={`create ${search}`} onSelect={() => setNewName(search)}>
            <GitBranchPlusIcon />
            <span className='min-w-0 flex-1 truncate'>{search ? t`Create branch "${search}"` : t`Create branch…`}</span>
            <span className='shrink-0 truncate text-[11px] text-muted-foreground'>
              <Trans>
                from <span className='font-mono'>{base}</span>
              </Trans>
            </span>
          </CommandItem>
        </CommandGroup>
      </CommandList>
      {isWorktree || hasElsewhere ? (
        <p className='border-t border-line px-2 py-2 text-[11px] leading-4 text-muted-foreground'>
          {isWorktree ? (
            <Trans>
              A branch checked out in another worktree can’t be checked out here too. Switching only changes this
              thread’s worktree.
            </Trans>
          ) : (
            <Trans>A branch checked out in another worktree can’t be checked out here too.</Trans>
          )}
        </p>
      ) : null}
    </Command>
  )
}
