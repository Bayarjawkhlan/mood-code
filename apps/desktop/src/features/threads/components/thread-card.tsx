import { Trans, useLingui } from '@lingui/react/macro'
import { Link } from '@tanstack/react-router'
import { revealInFinder } from '@/features/files/utils'
import { GitActions } from '@/features/git/components/git-actions'
import { useGit } from '@/features/git/store'
import { useGitOverview } from '@/features/git/utils'
import { useCapabilities } from '@/features/models/store'
import { useSettingsDialog } from '@/features/settings/store'
import { IconTooltip } from '@/features/shortcuts/components/icon-button'
import { copyToClipboard } from '@/features/sidebar/utils'
import { ProjectAvatar } from '@/features/workspace/components/project-avatar'
import type { ActiveLocation, SubThread } from '@/features/workspace/types'
import { runningSubagents } from '@/features/workspace/utils'
import { cn } from '@/lib/utils'
import {
  BotIcon,
  CopyIcon,
  FolderOpenIcon,
  GitForkIcon,
  HistoryIcon,
  MessageCircleQuestionIcon,
  Settings2Icon
} from 'lucide-react'
import { useRollBack, useThreadField } from '../utils'
import { SubThreadStatusBadge } from './sub-thread-status'

const ROW =
  'focus-ring flex h-8 w-full min-w-0 items-center gap-2 rounded-md px-2 text-left text-[0.875rem] hover:bg-accent disabled:pointer-events-none disabled:opacity-50 [&>svg]:size-4 [&>svg]:shrink-0 [&>svg]:text-muted-foreground'

const ICON_ACTION =
  'focus-ring flex size-6 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground [&>svg]:size-3.5'

type ThreadCardProps = {
  threadId: string
  location: ActiveLocation | null
  subThreads: Array<SubThread>
  className?: string
  onFork?: () => void
  onAction?: () => void
}

export const ThreadCard = ({ threadId, location, subThreads, className, onFork, onAction }: ThreadCardProps) => {
  const { t } = useLingui()

  const root = location?.root ?? null
  const isRepo = useGit((state) => root !== null && state.root === root && state.status?.isRepo === true)
  const openProjectSettings = useSettingsDialog((state) => state.openProject)
  const canRewindChat = useCapabilities(useThreadField(threadId, 'agent'))?.rewind === true
  const isRunning = useThreadField(threadId, 'turnStartedAt') != null
  const rollBack = useRollBack(threadId)

  useGitOverview(root)

  const handleRollBack = () => {
    onAction?.()
    rollBack?.()
  }

  const handleFork = () => {
    onAction?.()
    onFork?.()
  }

  const handleProjectSettings = (key: string) => {
    onAction?.()
    openProjectSettings(key)
  }

  if (!location && !onFork && !rollBack && subThreads.length === 0) return null

  const running = runningSubagents({ subThreads })
  const count = subThreads.length
  const subThreadsLabel = running > 0 ? t`Sub-threads · ${count} · ${running} running` : t`Sub-threads · ${count}`
  const forkRow =
    onFork || rollBack ? (
      <>
        {onFork ? (
          <button type='button' className={ROW} onClick={handleFork}>
            <GitForkIcon />
            <Trans>Fork thread</Trans>
          </button>
        ) : null}
        {rollBack ? (
          <button type='button' className={ROW} disabled={isRunning} onClick={handleRollBack}>
            <HistoryIcon />
            {canRewindChat ? <Trans>Roll back to start…</Trans> : <Trans>Restore files to the start…</Trans>}
          </button>
        ) : null}
      </>
    ) : null
  return (
    <aside
      aria-label={t`Thread details`}
      className={cn(
        'flex w-64 flex-col overflow-hidden rounded-xl border bg-popover/95 text-popover-foreground shadow-lg backdrop-blur',
        className
      )}
    >
      {location ? (
        <div className='flex flex-col p-1'>
          <div className='flex h-8 min-w-0 items-center gap-2 pr-1 pl-2 text-[0.875rem]'>
            <ProjectAvatar project={location.project} size='sm' />
            <span className='min-w-0 flex-1 truncate text-muted-foreground' title={location.root}>
              {location.name}
            </span>
            <IconTooltip label={t`Copy path`}>
              <button
                type='button'
                aria-label={t`Copy path`}
                onClick={() => void copyToClipboard(location.root, t`Path`)}
                className={ICON_ACTION}
              >
                <CopyIcon />
              </button>
            </IconTooltip>
            <IconTooltip label={t`Reveal in Finder`}>
              <button
                type='button'
                aria-label={t`Reveal in Finder`}
                onClick={() => revealInFinder(location.root)}
                className={ICON_ACTION}
              >
                <FolderOpenIcon />
              </button>
            </IconTooltip>
          </div>
          {location.project ? (
            <button type='button' className={ROW} onClick={() => handleProjectSettings(location.key)}>
              <Settings2Icon />
              <Trans>Project settings…</Trans>
            </button>
          ) : null}
          {forkRow}
        </div>
      ) : (
        forkRow && <div className='flex flex-col p-1'>{forkRow}</div>
      )}
      {isRepo && root !== null ? (
        <div className='border-t p-1'>
          <GitActions root={root} className='rounded-none border-0 bg-transparent p-0' />
        </div>
      ) : null}
      {subThreads.length > 0 ? (
        <div className='flex flex-col border-t p-1 first:border-t-0'>
          <span className='px-2 pt-1.5 pb-1 text-[0.75rem] text-muted-foreground'>{subThreadsLabel}</span>
          <div className='flex max-h-56 flex-col overflow-y-auto'>
            {subThreads.map((sub) => {
              const Icon = sub.kind === 'side' ? MessageCircleQuestionIcon : BotIcon
              return (
                <Link
                  key={sub.id}
                  to='/threads/$threadId/$subThreadId'
                  params={{ threadId, subThreadId: sub.id }}
                  className={ROW}
                  onClick={onAction}
                >
                  <Icon />
                  <span className='min-w-0 flex-1 truncate'>{sub.kind === 'side' ? t`Side question` : sub.title}</span>
                  <SubThreadStatusBadge status={sub.status} />
                </Link>
              )
            })}
          </div>
        </div>
      ) : null}
    </aside>
  )
}
