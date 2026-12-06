import {
  ChevronDownIcon,
  CloudUploadIcon,
  FileDiffIcon,
  GitBranchIcon,
  GitCommitHorizontalIcon,
  GitPullRequestIcon,
  PencilLineIcon,
  UploadIcon
} from 'lucide-react'
import { type ReactNode, useState } from 'react'

import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Spinner } from '@/components/ui/spinner'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useSettings } from '@/features/settings/store'
import { useLayout } from '@/features/shell/store'
import { cn } from '@/lib/utils'

import { useGit } from '../store'
import { commitFlow, formatCount, pushOnly } from '../utils'
import { BranchPicker } from './branch-picker'
import { CommitDialog } from './commit-dialog'

const ROW =
  'focus-ring flex h-8 w-full min-w-0 items-center gap-2 rounded-md px-2 text-left hover:bg-accent disabled:pointer-events-none disabled:opacity-50 [&>svg]:size-4 [&>svg]:shrink-0 [&>svg]:text-muted-foreground'

type GitPopoverProps = { root: string | null }

export const GitPopover = ({ root }: GitPopoverProps) => {
  const status = useGit((state) => state.status)
  const summary = useGit((state) => state.summary)
  const branches = useGit((state) => state.branches)
  const busy = useGit((state) => state.busy)
  const hasGh = useGit((state) => state.hasGh)
  const editFirst = useSettings((state) => state.commitEditFirst)

  const [isOpen, setIsOpen] = useState(false)
  const [view, setView] = useState<'main' | 'branches'>('main')

  const handleOpenChange = (open: boolean) => {
    setIsOpen(open)
    setView('main')
    if (open && root) {
      void useGit.getState().refresh(root)
      void useGit.getState().loadOverview(root)
      void useGit.getState().loadTools()
    }
  }

  const run = (action: () => Promise<void>) => {
    setIsOpen(false)
    void action()
  }

  const handleShowChanges = () => {
    setIsOpen(false)
    useLayout.getState().showRightSidebar('git')
  }

  const isRepo = root !== null && status?.isRepo === true
  const branch = status?.branch ?? null
  const label = isRepo ? (branch ?? 'Detached HEAD') : 'Git'
  const current = branches?.branches.find((item) => !item.isRemote && item.name === branch)
  const tooltip = root === null ? 'No project' : isRepo ? 'Git' : 'Not a git repository'
  return (
    <>
      <Popover open={isOpen} onOpenChange={handleOpenChange}>
        <Tooltip>
          <TooltipTrigger asChild>
            <PopoverTrigger asChild>
              <button
                type="button"
                aria-label={`Git: ${label}`}
                disabled={root === null}
                className="focus-ring flex h-7 max-w-44 min-w-0 items-center gap-1.5 rounded-md px-2 text-muted-foreground hover:bg-accent hover:text-foreground disabled:opacity-50 aria-expanded:bg-accent aria-expanded:text-foreground"
              >
                {busy ? <Spinner className="size-3.5" /> : <GitBranchIcon className="size-4 shrink-0" />}
                <span className="truncate text-xs">{label}</span>
              </button>
            </PopoverTrigger>
          </TooltipTrigger>
          <TooltipContent side="bottom">{tooltip}</TooltipContent>
        </Tooltip>
        <PopoverContent align="end" className="w-72 gap-0 p-1">
          {view === 'branches' && root ? (
            <BranchPicker root={root} onBack={() => setView('main')} onDone={() => setIsOpen(false)} />
          ) : (
            <div className="flex flex-col">
              {isRepo && root ? (
                <>
                  <button type="button" className={ROW} onClick={() => setView('branches')} disabled={busy !== null}>
                    <GitBranchIcon />
                    <span className="min-w-0 flex-1 truncate">{label}</span>
                    {current && (current.ahead > 0 || current.behind > 0) ? (
                      <span className="shrink-0 font-mono text-[11px] text-muted-foreground tabular-nums">
                        {current.ahead > 0 ? `↑${current.ahead}` : ''}
                        {current.behind > 0 ? ` ↓${current.behind}` : ''}
                      </span>
                    ) : null}
                    <ChevronDownIcon className="size-3.5! text-muted-foreground" />
                  </button>
                  <SplitRow
                    icon={busy === 'commitPush' ? <Spinner /> : <CloudUploadIcon />}
                    label="Commit & push"
                    disabled={busy !== null}
                    onClick={() => run(() => commitFlow(root, { push: true, openPr: false }, editFirst))}
                    menuLabel="More commit actions"
                  >
                    <DropdownMenuItem
                      onSelect={() => run(() => commitFlow(root, { push: false, openPr: false }, editFirst))}
                    >
                      <GitCommitHorizontalIcon />
                      Commit only
                    </DropdownMenuItem>
                    <DropdownMenuItem onSelect={() => run(() => pushOnly(root))}>
                      <UploadIcon />
                      Push only
                    </DropdownMenuItem>
                    <DropdownMenuItem onSelect={() => run(() => commitFlow(root, { push: true, openPr: false }, true))}>
                      <PencilLineIcon />
                      Edit message first
                    </DropdownMenuItem>
                    {hasGh ? (
                      <DropdownMenuItem
                        onSelect={() => run(() => commitFlow(root, { push: true, openPr: true }, editFirst))}
                      >
                        <GitPullRequestIcon />
                        Commit, push & open PR
                      </DropdownMenuItem>
                    ) : null}
                  </SplitRow>
                  <button type="button" className={ROW} onClick={handleShowChanges}>
                    <FileDiffIcon />
                    <span className="shrink-0">Changes</span>
                    <span className="min-w-0 flex-1 truncate text-muted-foreground">
                      {summary ? (summary.base ? `vs ${summary.base}` : 'uncommitted') : ''}
                    </span>
                    {summary ? (
                      <span className="flex shrink-0 gap-1.5 font-mono text-xs tabular-nums">
                        <span className="text-git-added">+{formatCount(summary.added)}</span>
                        <span className="text-git-deleted">−{formatCount(summary.removed)}</span>
                      </span>
                    ) : (
                      <Spinner className="size-3.5" />
                    )}
                  </button>
                </>
              ) : (
                <p className="px-2 py-1.5 text-xs text-muted-foreground">
                  {root === null ? 'Open a session in a project to use git.' : 'This folder is not a git repository.'}
                </p>
              )}
            </div>
          )}
        </PopoverContent>
      </Popover>
      {root ? <CommitDialog root={root} /> : null}
    </>
  )
}

type SplitRowProps = {
  icon: ReactNode
  label: string
  menuLabel: string
  disabled?: boolean
  onClick: () => void
  children: ReactNode
}

const SplitRow = ({ icon, label, menuLabel, disabled, onClick, children }: SplitRowProps) => (
  <div className="flex items-center gap-0.5">
    <button type="button" className={cn(ROW, 'flex-1')} onClick={onClick} disabled={disabled}>
      {icon}
      <span className="truncate">{label}</span>
    </button>
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          aria-label={menuLabel}
          disabled={disabled}
          className="focus-ring flex size-8 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground disabled:opacity-50 aria-expanded:bg-accent"
        >
          <ChevronDownIcon className="size-3.5" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-52">
        {children}
      </DropdownMenuContent>
    </DropdownMenu>
  </div>
)
