import { Plural, Trans, useLingui } from '@lingui/react/macro'
import { useShallow } from 'zustand/react/shallow'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from '@/components/ui/command'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { baseName } from '@/features/files/paths'
import { useSettings } from '@/features/settings/store'
import { useWorkspace } from '@/features/workspace/store'
import type { GitBranches } from '@/lib/ipc'
import { cn } from '@/lib/utils'
import { CheckIcon, ChevronDownIcon } from 'lucide-react'
import { branchOptions } from '../folder-branch'
import { existingWorktrees, hiddenBranches } from '../targets'
import type { SwitchBlock, WorkspaceChoice } from '../types'
import { branchPreview, defaultBase } from '../utils'

const segment =
  'h-8 min-w-0 rounded-none! border-line px-2 text-[13px] text-fg2 not-last:border-r data-[state=on]:bg-raise data-[state=on]:text-foreground'

type CheckoutFieldProps = {
  projectId: string
  root: string
  branches: GitBranches | null
  value: WorkspaceChoice
  switchTo: string | null
  switchBlock: SwitchBlock | null
  prompt: string
  onChange: (value: WorkspaceChoice) => void
}

export const CheckoutField = ({
  projectId,
  root,
  branches,
  value,
  switchTo,
  switchBlock,
  prompt,
  onChange
}: CheckoutFieldProps) => {
  const { t } = useLingui()

  const branchPrefix = useSettings((state) => state.worktreeBranchPrefix)
  const worktrees = useWorkspace(useShallow((state) => existingWorktrees(state.threads, projectId)))

  const hidden = useWorkspace(useShallow((state) => hiddenBranches(state.threads)))

  const fallbackBase = branches ? defaultBase(branches) : null
  const base = value.kind === 'worktree' ? value.base : null

  const handleKindChange = (kind: string) => {
    if (kind === 'checkout') onChange({ kind: 'checkout' })
    else if (kind === 'worktree' && fallbackBase !== null) onChange({ kind: 'worktree', base: base ?? fallbackBase })
    else if (kind === 'existing' && worktrees[0]) onChange({ kind: 'existing', worktree: worktrees[0] })
  }

  const handlePickBranch = (branch: string) => onChange({ kind: 'checkout', branch })

  const handlePickWorktree = (path: string) => {
    const worktree = worktrees.find((candidate) => candidate.path === path)
    if (worktree) onChange({ kind: 'existing', worktree })
  }

  const options = branches ? branchOptions(branches, hidden) : []
  const main = options.find((option) => option.name === branches?.defaultBranch) ?? null
  const current = branches?.current ?? null
  const folder = baseName(root)
  const pickedBranch = value.kind === 'checkout' ? value.branch : undefined
  const folderBranch = pickedBranch ?? current ?? t`detached HEAD`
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
          <Trans>Main folder</Trans>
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
          <>
            <span className='min-w-0 truncate'>{folder}</span>
            {branches === null ? null : (
              <>
                <span aria-hidden>·</span>
                <PickerPopover
                  label={t`Branch: ${folderBranch}`}
                  placeholder={t`Branch`}
                  empty={t`No branch matches`}
                  heading={t`Branch of this folder`}
                  options={options.map(({ name, isElsewhere }) => ({
                    id: name,
                    name,
                    note: isElsewhere ? t`in a worktree` : undefined
                  }))}
                  selected={folderBranch}
                  onPick={handlePickBranch}
                  className='min-w-0'
                >
                  {folderBranch}
                </PickerPopover>
                {main !== null && !main.isElsewhere && folderBranch !== main.name ? (
                  <UseMain branch={main.name} onClick={() => handlePickBranch(main.name)} />
                ) : null}
              </>
            )}
          </>
        ) : (
          <>
            <span className='min-w-0 truncate'>{branchPreview(branchPrefix, prompt)}</span>
            <span aria-hidden>·</span>
            <PickerPopover
              label={t`Base branch: ${base}`}
              placeholder={t`Base branch`}
              empty={t`No branch matches`}
              heading={t`Branch from`}
              options={options.map(({ name }) => ({ id: name, name }))}
              selected={base}
              onPick={(name) => onChange({ kind: 'worktree', base: name })}
              className='max-w-1/2 shrink-0'
            >
              <Trans>from {base}</Trans>
            </PickerPopover>
            {main !== null && base !== main.name ? (
              <UseMain branch={main.name} onClick={() => onChange({ kind: 'worktree', base: main.name })} />
            ) : null}
          </>
        )}
      </div>
      {switchTo === null || branches === null ? null : (
        <SwitchNote
          folder={folder}
          from={current ?? t`detached HEAD`}
          to={switchTo}
          block={switchBlock}
          onUseWorktree={() => onChange({ kind: 'worktree', base: switchTo })}
        />
      )}
    </div>
  )
}

const UseMain = ({ branch, onClick }: { branch: string; onClick: () => void }) => (
  <Button variant='outline' size='xs' onClick={onClick} className='ml-auto shrink-0 font-sans text-foreground'>
    <Trans>Use {branch}</Trans>
  </Button>
)

type SwitchNoteProps = {
  folder: string
  from: string
  to: string
  block: SwitchBlock | null
  onUseWorktree: () => void
}

const SwitchNote = ({ folder, from, to, block, onUseWorktree }: SwitchNoteProps) => (
  <div role='status' className='flex flex-col items-start gap-1.5 text-xs text-muted-foreground'>
    {block === null ? (
      <p>
        <Trans>
          When it starts, {folder} switches from {from} to {to}, for every thread in that folder.
        </Trans>
      </p>
    ) : (
      <>
        <p className='text-foreground'>
          {block.kind === 'running' ? (
            <Trans>
              {folder} can’t switch to {to} while a thread is running in it.
            </Trans>
          ) : block.kind === 'noBranch' ? (
            <Trans>
              {folder} can’t switch to {to} because it is on no branch now. Switch it in the Git tab first.
            </Trans>
          ) : (
            <Plural
              value={block.count}
              one={`${folder} can’t switch to ${to}: # file in it has uncommitted changes.`}
              other={`${folder} can’t switch to ${to}: # files in it have uncommitted changes.`}
            />
          )}
        </p>
        <Button variant='outline' size='xs' onClick={onUseWorktree}>
          <Trans>New worktree from {to}</Trans>
        </Button>
      </>
    )}
  </div>
)

type PickerPopoverProps = {
  label: string
  placeholder: string
  empty: string
  heading: string
  options: Array<{ id: string; name: string; note?: string }>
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
                  disabled={option.note !== undefined}
                  onSelect={() => handlePick(option.id)}
                >
                  <span className='min-w-0 flex-1 truncate font-mono text-xs'>{option.name}</span>
                  {option.note ? <span className='text-[11px] text-muted-foreground'>{option.note}</span> : null}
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
