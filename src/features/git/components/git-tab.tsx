import { FolderGit2Icon, RefreshCwIcon } from 'lucide-react'
import { useEffect } from 'react'

import { Button } from '@/components/ui/button'
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyTitle } from '@/components/ui/empty'
import { ScrollArea } from '@/components/ui/scroll-area'
import { Spinner } from '@/components/ui/spinner'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { IssuesButton } from '@/features/issues/components/issues-button'
import type { ActiveLocation } from '@/features/workspace/types'

import { useGit } from '../store'
import { initRepository, refreshAll } from '../utils'
import { BranchGuardDialog } from './branch-guard-dialog'
import { ChangesList } from './changes-list'
import { CommitBox } from './commit-box'
import { CommitDialog } from './commit-dialog'
import { GitActions } from './git-actions'

export const GitTab = ({ location }: { location: ActiveLocation }) => {
  const statusRoot = useGit((state) => state.root)
  const status = useGit((state) => state.status)
  const busy = useGit((state) => state.busy)
  const loadOverview = useGit((state) => state.loadOverview)
  const loadGh = useGit((state) => state.loadGh)

  const root = location.root

  useEffect(() => {
    void loadGh()
  }, [loadGh])

  // The status changes after every file system event, and the ahead count and diff summary move with it.
  useEffect(() => {
    if (status?.isRepo) void loadOverview(root)
  }, [root, status, loadOverview])

  const isLoaded = statusRoot === root && status !== null
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex h-7 shrink-0 items-center gap-1 pr-1.5 pl-3">
        <span className="min-w-0 flex-1 truncate text-[11px] font-semibold tracking-wide text-muted-foreground uppercase">
          Source control
        </span>
        <IssuesButton location={location} />
        <Tooltip>
          <TooltipTrigger asChild>
            <button
              type="button"
              aria-label="Refresh"
              onClick={() => refreshAll(root)}
              className="icon-action size-6! focus-ring"
            >
              <RefreshCwIcon />
            </button>
          </TooltipTrigger>
          <TooltipContent side="bottom">Refresh</TooltipContent>
        </Tooltip>
      </div>
      {!isLoaded ? (
        <p className="p-3 text-xs text-muted-foreground">Loading git status…</p>
      ) : !status.isRepo ? (
        <Empty className="flex-1 justify-start gap-2 p-4 pt-8">
          <EmptyHeader>
            <EmptyTitle className="text-[13px]">This folder is not a git repository</EmptyTitle>
            <EmptyDescription className="text-[12px]">
              Initialize one to track changes, commit and push from here.
            </EmptyDescription>
          </EmptyHeader>
          <EmptyContent>
            <Button size="sm" disabled={busy !== null} onClick={() => void initRepository(root)}>
              {busy?.action === 'init' ? <Spinner /> : <FolderGit2Icon />}
              Initialize repository
            </Button>
          </EmptyContent>
        </Empty>
      ) : (
        <ScrollArea className="min-h-0 flex-1 [&_[data-slot=scroll-area-viewport]>div]:block!">
          <div className="flex flex-col gap-3 p-2">
            <GitActions root={root} />
            <CommitBox root={root} />
            <ChangesList root={root} />
          </div>
        </ScrollArea>
      )}
      <CommitDialog root={root} />
      <BranchGuardDialog root={root} />
    </div>
  )
}
