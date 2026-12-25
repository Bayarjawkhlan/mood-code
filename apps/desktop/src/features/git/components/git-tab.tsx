import { Trans, useLingui } from '@lingui/react/macro'
import { useEffect } from 'react'
import { Button } from '@/components/ui/button'
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyTitle } from '@/components/ui/empty'
import { ScrollArea } from '@/components/ui/scroll-area'
import { Spinner } from '@/components/ui/spinner'
import { OpenInOneEditor } from '@/features/excerpts/components/open-in-one-editor'
import { openChanges } from '@/features/excerpts/sources'
import { ConflictsList } from '@/features/git-editor/components/conflicts-list'
import { FileHistory } from '@/features/git-editor/components/file-history'
import { UnfinishedBar } from '@/features/git-editor/components/unfinished-bar'
import { useGitEditor } from '@/features/git-editor/store'
import { IssuesButton } from '@/features/issues/components/issues-button'
import { PullRequestsButton } from '@/features/pull-requests/components/pull-requests-button'
import { ReviewBar } from '@/features/review-notes/components/review-bar'
import { IconTooltip } from '@/features/shortcuts/components/icon-button'
import { GitMissingAlert } from '@/features/source-control/components/git-missing-alert'
import { useSourceControl } from '@/features/source-control/store'
import type { ActiveLocation } from '@/features/workspace/types'
import { FolderGit2Icon, RefreshCwIcon } from 'lucide-react'
import { useGit } from '../store'
import { initRepository, refreshAll, useGitOverview } from '../utils'
import { ChangesList } from './changes-list'
import { CommitBox } from './commit-box'
import { GitActions } from './git-actions'

export const GitTab = ({ location }: { location: ActiveLocation }) => {
  const { t } = useLingui()
  const statusRoot = useGit((state) => state.root)
  const status = useGit((state) => state.status)
  const busy = useGit((state) => state.busy)
  const loadGh = useGit((state) => state.loadGh)
  const git = useSourceControl((state) => state.git)

  const history = useGitEditor((state) => state.history)

  const root = location.root

  useEffect(() => {
    void loadGh()
  }, [loadGh])

  useGitOverview(root)

  const isLoaded = statusRoot === root && status !== null
  return (
    <div className='flex min-h-0 flex-1 flex-col'>
      <div className='flex h-7 shrink-0 items-center gap-1 pr-1.5 pl-3'>
        <span className='min-w-0 flex-1 truncate text-[11px] font-semibold tracking-wide text-muted-foreground uppercase'>
          <Trans>Source control</Trans>
        </span>
        {isLoaded && status.files.length > 0 ? (
          <OpenInOneEditor command='excerpts.changes' onOpen={() => void openChanges(root)} />
        ) : null}
        <IssuesButton location={location} />
        <PullRequestsButton />
        <IconTooltip label={t`Refresh`}>
          <button
            type='button'
            aria-label={t`Refresh`}
            onClick={() => refreshAll(root)}
            className='icon-action size-6! focus-ring'
          >
            <RefreshCwIcon />
          </button>
        </IconTooltip>
      </div>
      {git?.type === 'missing' ? (
        <GitMissingAlert git={git} />
      ) : !isLoaded ? (
        <p className='p-3 text-xs text-muted-foreground'>{git === null ? t`Checking git…` : t`Loading git status…`}</p>
      ) : status.problem !== null ? (
        <Empty className='flex-1 justify-start gap-2 p-4 pt-8'>
          <EmptyHeader>
            <EmptyTitle className='text-[13px]'>
              <Trans>Git could not read this folder</Trans>
            </EmptyTitle>
            <EmptyDescription className='text-[12px] break-words'>{status.problem}</EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : !status.isRepo ? (
        <Empty className='flex-1 justify-start gap-2 p-4 pt-8'>
          <EmptyHeader>
            <EmptyTitle className='text-[13px]'>
              <Trans>This folder is not a git repository</Trans>
            </EmptyTitle>
            <EmptyDescription className='text-[12px]'>
              <Trans>Initialize one to track changes, commit and push from here.</Trans>
            </EmptyDescription>
          </EmptyHeader>
          <EmptyContent>
            <Button size='sm' disabled={busy !== null} onClick={() => void initRepository(root)}>
              {busy?.action === 'init' ? <Spinner /> : <FolderGit2Icon />}
              <Trans>Initialize repository</Trans>
            </Button>
          </EmptyContent>
        </Empty>
      ) : history ? (
        <FileHistory history={history} />
      ) : (
        <>
          <ReviewBar target={{ kind: 'local', root }} className='border-t' />
          <UnfinishedBar location={location} />
          <ScrollArea className='min-h-0 flex-1 [&_[data-slot=scroll-area-viewport]>div]:block!'>
            <div className='flex flex-col gap-3 p-2'>
              <GitActions
                root={root}
                projectFolder={location.project?.path ?? null}
                isWorktree={location.branch !== undefined}
              />
              <CommitBox root={root} />
              <ConflictsList location={location} />
              <ChangesList root={root} />
            </div>
          </ScrollArea>
        </>
      )}
    </div>
  )
}
