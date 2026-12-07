import { Trans, useLingui } from '@lingui/react/macro'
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
import { setThreadArchived, setThreadPinned } from '@/features/workspace/utils'

import { useThreadPlacement } from '../utils'

type ThreadActionsMenuProps = {
  threadId: string
  location: ActiveLocation | null
  onFork?: () => void
}

export const ThreadActionsMenu = ({ threadId, location, onFork }: ThreadActionsMenuProps) => {
  const { t } = useLingui()

  const root = location?.root ?? null
  const status = useGit((state) => (root !== null && state.root === root ? state.status : null))
  const summary = useGit((state) => (root !== null && state.root === root ? state.summary : null))
  const isBusy = useGit((state) => state.busy !== null)
  const splitCount = useSplits((state) => state.splits.length)
  const splitIndex = useSplits((state) => state.splits.findIndex((split) => split.threadId === threadId))
  const setPickerOpen = useSplits((state) => state.setPickerOpen)
  const closeSplit = useSplits((state) => state.close)
  const openProjectSettings = useSettingsDialog((state) => state.openProject)
  const placement = useThreadPlacement(threadId)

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
  const base = summary?.base
  return (
    <Popover open={isBranchOpen} onOpenChange={setBranchOpen}>
      <DropdownMenu>
        <IconTooltip label={t`Thread actions`}>
          <PopoverAnchor asChild>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="icon-xs" aria-label={t`Thread actions`} className="text-muted-foreground">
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
                <Trans>Reveal in Finder</Trans>
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => void copyToClipboard(location.root, t`Path`)}>
                <CopyIcon />
                <Trans>Copy path</Trans>
              </DropdownMenuItem>
              {location.project ? (
                <DropdownMenuItem onSelect={() => openProjectSettings(location.key)}>
                  <Settings2Icon />
                  <Trans>Project settings…</Trans>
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
                  <span className="min-w-0 flex-1 truncate">{status.branch ?? t`Detached HEAD`}</span>
                </DropdownMenuItem>
                <DropdownMenuItem disabled={isBusy} onSelect={() => startCommit(root, 'commitPush')}>
                  <CloudUploadIcon />
                  <Trans>Commit & push</Trans>
                </DropdownMenuItem>
                <DropdownMenuItem disabled={isBusy} onSelect={() => startCommit(root, 'commit')}>
                  <GitCommitHorizontalIcon />
                  <Trans>Commit</Trans>
                </DropdownMenuItem>
                <DropdownMenuItem disabled={isBusy} onSelect={() => void pushOnly(root)}>
                  <UploadIcon />
                  <Trans>Push</Trans>
                </DropdownMenuItem>
                {summary ? (
                  <DropdownMenuLabel className="flex items-center gap-2 font-normal text-muted-foreground">
                    <FileDiffIcon className="size-4" />
                    <span className="min-w-0 flex-1 truncate">
                      {base ? t`Changes vs ${base}` : t`Uncommitted changes`}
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
              <Trans>Open thread in split…</Trans>
            </DropdownMenuItem>
            {splitCount > 1 && splitIndex !== -1 ? (
              <DropdownMenuItem onSelect={() => closeSplit(splitIndex)}>
                <XIcon />
                <Trans>Close split</Trans>
              </DropdownMenuItem>
            ) : null}
            {onFork ? (
              <DropdownMenuItem onSelect={onFork}>
                <GitForkIcon />
                <Trans>Fork thread</Trans>
              </DropdownMenuItem>
            ) : null}
          </DropdownMenuGroup>
          <DropdownMenuSeparator />
          <DropdownMenuGroup>
            {placement.isArchived ? null : (
              <DropdownMenuItem onSelect={() => setThreadPinned(threadId, !placement.isPinned)}>
                {placement.isPinned ? <PinOffIcon /> : <PinIcon />}
                {placement.isPinned ? <Trans>Unpin thread</Trans> : <Trans>Pin thread</Trans>}
              </DropdownMenuItem>
            )}
            <DropdownMenuItem
              disabled={placement.isRunning && !placement.isArchived}
              onSelect={() => setThreadArchived(threadId, !placement.isArchived)}
            >
              {placement.isArchived ? <ArchiveRestoreIcon /> : <ArchiveIcon />}
              {placement.isArchived ? <Trans>Restore from archive</Trans> : <Trans>Archive thread</Trans>}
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
