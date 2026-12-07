import {
  ArchiveIcon,
  ArchiveRestoreIcon,
  CloudUploadIcon,
  Columns2Icon,
  CopyIcon,
  FileDiffIcon,
  FolderOpenIcon,
  GitBranchIcon,
  GitCommitHorizontalIcon,
  GitForkIcon,
  MoreHorizontalIcon,
  PinIcon,
  PinOffIcon,
  Settings2Icon,
  UploadIcon,
  XIcon
} from 'lucide-react'
import { useRef, useState } from 'react'

import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { Popover, PopoverAnchor, PopoverContent } from '@/components/ui/popover'
import { revealInFinder } from '@/features/files/utils'
import { BranchPicker } from '@/features/git/components/branch-picker'
import { useGit } from '@/features/git/store'
import { formatCount, pushOnly, startCommit, useGitOverview } from '@/features/git/utils'
import { useSettingsDialog } from '@/features/settings/store'
import { IconTooltip } from '@/features/shortcuts/components/icon-button'
import { copyToClipboard } from '@/features/sidebar/utils'
import { MAX_SPLITS } from '@/features/splits/constants'
import { useSplits } from '@/features/splits/store'
import { ProjectAvatar } from '@/features/workspace/components/project-avatar'
import type { ActiveLocation } from '@/features/workspace/types'
import { setSessionArchived, setSessionPinned } from '@/features/workspace/utils'

import { useSessionPlacement } from '../utils'

type SessionActionsMenuProps = {
  sessionId: string
  location: ActiveLocation | null
  onFork?: () => void
}

export const SessionActionsMenu = ({ sessionId, location, onFork }: SessionActionsMenuProps) => {
  const root = location?.root ?? null
  const status = useGit((state) => (root !== null && state.root === root ? state.status : null))
  const summary = useGit((state) => (root !== null && state.root === root ? state.summary : null))
  const isBusy = useGit((state) => state.busy !== null)
  const splitCount = useSplits((state) => state.splits.length)
  const splitIndex = useSplits((state) => state.splits.findIndex((split) => split.sessionId === sessionId))
  const setPickerOpen = useSplits((state) => state.setPickerOpen)
  const closeSplit = useSplits((state) => state.close)
  const openProjectSettings = useSettingsDialog((state) => state.openProject)
  const placement = useSessionPlacement(sessionId)

  const [isBranchOpen, setBranchOpen] = useState(false)
  const opensBranchRef = useRef(false)

  useGitOverview(root)

  const handleOpenBranches = () => {
    opensBranchRef.current = true
    setBranchOpen(true)
  }

  // Focus going back to the trigger would count as outside the branch popover and close it at once.
  const handleMenuCloseAutoFocus = (event: Event) => {
    if (!opensBranchRef.current) return
    opensBranchRef.current = false
    event.preventDefault()
  }

  const isRepo = root !== null && status?.isRepo === true
  return (
    <Popover open={isBranchOpen} onOpenChange={setBranchOpen}>
      <DropdownMenu>
        <IconTooltip label="Session actions">
          <PopoverAnchor asChild>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="icon-xs" aria-label="Session actions" className="text-muted-foreground">
                <MoreHorizontalIcon />
              </Button>
            </DropdownMenuTrigger>
          </PopoverAnchor>
        </IconTooltip>
        <DropdownMenuContent align="end" className="w-64" onCloseAutoFocus={handleMenuCloseAutoFocus}>
          {location ? (
            <DropdownMenuGroup>
              <DropdownMenuLabel className="flex min-w-0 items-center gap-2">
                <ProjectAvatar project={location.project} size="sm" />
                <span className="truncate">{location.name}</span>
              </DropdownMenuLabel>
              <DropdownMenuItem onSelect={() => revealInFinder(location.root)}>
                <FolderOpenIcon />
                Reveal in Finder
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => void copyToClipboard(location.root, 'Path')}>
                <CopyIcon />
                Copy path
              </DropdownMenuItem>
              {location.project ? (
                <DropdownMenuItem onSelect={() => openProjectSettings(location.key)}>
                  <Settings2Icon />
                  Project settings…
                </DropdownMenuItem>
              ) : null}
            </DropdownMenuGroup>
          ) : null}
          {isRepo ? (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuGroup>
                <DropdownMenuItem disabled={isBusy} onSelect={handleOpenBranches}>
                  <GitBranchIcon />
                  <span className="min-w-0 flex-1 truncate">{status.branch ?? 'Detached HEAD'}</span>
                </DropdownMenuItem>
                <DropdownMenuItem disabled={isBusy} onSelect={() => startCommit(root, 'commitPush')}>
                  <CloudUploadIcon />
                  Commit & push
                </DropdownMenuItem>
                <DropdownMenuItem disabled={isBusy} onSelect={() => startCommit(root, 'commit')}>
                  <GitCommitHorizontalIcon />
                  Commit
                </DropdownMenuItem>
                <DropdownMenuItem disabled={isBusy} onSelect={() => void pushOnly(root)}>
                  <UploadIcon />
                  Push
                </DropdownMenuItem>
                {summary ? (
                  <DropdownMenuLabel className="flex items-center gap-2 font-normal text-muted-foreground">
                    <FileDiffIcon className="size-4" />
                    <span className="min-w-0 flex-1 truncate">
                      {summary.base ? `Changes vs ${summary.base}` : 'Uncommitted changes'}
                    </span>
                    <span className="flex shrink-0 gap-1.5 font-mono text-xs tabular-nums">
                      <span className="text-diff-added">+{formatCount(summary.added)}</span>
                      <span className="text-diff-deleted">−{formatCount(summary.removed)}</span>
                    </span>
                  </DropdownMenuLabel>
                ) : null}
              </DropdownMenuGroup>
            </>
          ) : null}
          <DropdownMenuSeparator />
          <DropdownMenuGroup>
            <DropdownMenuItem disabled={splitCount >= MAX_SPLITS} onSelect={() => setPickerOpen(true)}>
              <Columns2Icon />
              Open session in split…
            </DropdownMenuItem>
            {splitCount > 1 && splitIndex !== -1 ? (
              <DropdownMenuItem onSelect={() => closeSplit(splitIndex)}>
                <XIcon />
                Close split
              </DropdownMenuItem>
            ) : null}
            {onFork ? (
              <DropdownMenuItem onSelect={onFork}>
                <GitForkIcon />
                Fork session
              </DropdownMenuItem>
            ) : null}
          </DropdownMenuGroup>
          <DropdownMenuSeparator />
          <DropdownMenuGroup>
            {placement.isArchived ? null : (
              <DropdownMenuItem onSelect={() => setSessionPinned(sessionId, !placement.isPinned)}>
                {placement.isPinned ? <PinOffIcon /> : <PinIcon />}
                {placement.isPinned ? 'Unpin session' : 'Pin session'}
              </DropdownMenuItem>
            )}
            <DropdownMenuItem
              disabled={placement.isRunning && !placement.isArchived}
              onSelect={() => setSessionArchived(sessionId, !placement.isArchived)}
            >
              {placement.isArchived ? <ArchiveRestoreIcon /> : <ArchiveIcon />}
              {placement.isArchived ? 'Restore from archive' : 'Archive session'}
            </DropdownMenuItem>
          </DropdownMenuGroup>
        </DropdownMenuContent>
      </DropdownMenu>
      {root !== null ? (
        <PopoverContent align="end" className="w-72 gap-0 p-1">
          <BranchPicker root={root} onDone={() => setBranchOpen(false)} />
        </PopoverContent>
      ) : null}
    </Popover>
  )
}
