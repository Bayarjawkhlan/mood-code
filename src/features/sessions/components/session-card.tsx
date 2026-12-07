import { Link } from '@tanstack/react-router'
import {
  ArchiveIcon,
  ArchiveRestoreIcon,
  BotIcon,
  Columns2Icon,
  CopyIcon,
  FolderOpenIcon,
  GitForkIcon,
  MessageCircleQuestionIcon,
  PinIcon,
  PinOffIcon,
  Settings2Icon
} from 'lucide-react'

import { revealInFinder } from '@/features/files/utils'
import { GitActions } from '@/features/git/components/git-actions'
import { useGit } from '@/features/git/store'
import { useGitOverview } from '@/features/git/utils'
import { useSettingsDialog } from '@/features/settings/store'
import { IconTooltip } from '@/features/shortcuts/components/icon-button'
import { copyToClipboard } from '@/features/sidebar/utils'
import { MAX_SPLITS } from '@/features/splits/constants'
import { useSplits } from '@/features/splits/store'
import { ProjectAvatar } from '@/features/workspace/components/project-avatar'
import type { ActiveLocation, SubSession } from '@/features/workspace/types'
import { runningSubagents, setSessionArchived, setSessionPinned } from '@/features/workspace/utils'
import { cn } from '@/lib/utils'

import { useSessionPlacement } from '../utils'
import { SubSessionStatusBadge } from './sub-session-status'

const ROW =
  'focus-ring flex h-8 w-full min-w-0 items-center gap-2 rounded-md px-2 text-left text-[0.875rem] hover:bg-accent disabled:pointer-events-none disabled:opacity-50 [&>svg]:size-4 [&>svg]:shrink-0 [&>svg]:text-muted-foreground'

const ICON_ACTION =
  'focus-ring flex size-6 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground [&>svg]:size-3.5'

type SessionCardProps = {
  sessionId: string
  location: ActiveLocation | null
  subSessions: Array<SubSession>
  className?: string
  onFork?: () => void
}

export const SessionCard = ({ sessionId, location, subSessions, className, onFork }: SessionCardProps) => {
  const root = location?.root ?? null
  const isRepo = useGit((state) => root !== null && state.root === root && state.status?.isRepo === true)
  const canSplit = useSplits((state) => state.splits.length < MAX_SPLITS)
  const setPickerOpen = useSplits((state) => state.setPickerOpen)
  const openProjectSettings = useSettingsDialog((state) => state.openProject)
  const placement = useSessionPlacement(sessionId)

  useGitOverview(root)

  const running = runningSubagents({ subSessions })
  return (
    <aside
      aria-label="Session details"
      className={cn(
        'flex w-64 flex-col overflow-hidden rounded-xl border bg-popover/95 text-popover-foreground shadow-lg backdrop-blur',
        className
      )}
    >
      {location ? (
        <div className="flex flex-col p-1">
          <div className="flex h-8 min-w-0 items-center gap-2 pr-1 pl-2 text-[0.875rem]">
            <ProjectAvatar project={location.project} size="sm" />
            <span className="min-w-0 flex-1 truncate text-muted-foreground" title={location.root}>
              {location.name}
            </span>
            <IconTooltip label="Copy path">
              <button
                type="button"
                aria-label="Copy path"
                onClick={() => void copyToClipboard(location.root, 'Path')}
                className={ICON_ACTION}
              >
                <CopyIcon />
              </button>
            </IconTooltip>
            <IconTooltip label="Reveal in Finder">
              <button
                type="button"
                aria-label="Reveal in Finder"
                onClick={() => revealInFinder(location.root)}
                className={ICON_ACTION}
              >
                <FolderOpenIcon />
              </button>
            </IconTooltip>
          </div>
          {location.project ? (
            <button type="button" className={ROW} onClick={() => openProjectSettings(location.key)}>
              <Settings2Icon />
              Project settings…
            </button>
          ) : null}
        </div>
      ) : null}
      {isRepo && root !== null ? (
        <div className="border-t p-1">
          <GitActions root={root} className="rounded-none border-0 bg-transparent p-0" />
        </div>
      ) : null}
      {subSessions.length > 0 ? (
        <div className="flex flex-col border-t p-1">
          <span className="px-2 pt-1.5 pb-1 text-[0.75rem] text-muted-foreground">
            Sub-sessions · {subSessions.length}
            {running > 0 ? ` · ${running} running` : null}
          </span>
          <div className="flex max-h-56 flex-col overflow-y-auto">
            {subSessions.map((sub) => {
              const Icon = sub.kind === 'side' ? MessageCircleQuestionIcon : BotIcon
              return (
                <Link
                  key={sub.id}
                  to="/sessions/$sessionId/$subSessionId"
                  params={{ sessionId, subSessionId: sub.id }}
                  className={ROW}
                >
                  <Icon />
                  <span className="min-w-0 flex-1 truncate">{sub.kind === 'side' ? 'Side question' : sub.title}</span>
                  <SubSessionStatusBadge status={sub.status} />
                </Link>
              )
            })}
          </div>
        </div>
      ) : null}
      <div className="flex flex-col border-t p-1">
        <button type="button" className={ROW} disabled={!canSplit} onClick={() => setPickerOpen(true)}>
          <Columns2Icon />
          Open session in split…
        </button>
        {onFork ? (
          <button type="button" className={ROW} onClick={onFork}>
            <GitForkIcon />
            Fork session
          </button>
        ) : null}
        {placement.isArchived ? null : (
          <button type="button" className={ROW} onClick={() => setSessionPinned(sessionId, !placement.isPinned)}>
            {placement.isPinned ? <PinOffIcon /> : <PinIcon />}
            {placement.isPinned ? 'Unpin session' : 'Pin session'}
          </button>
        )}
        <button
          type="button"
          className={ROW}
          disabled={placement.isRunning && !placement.isArchived}
          onClick={() => setSessionArchived(sessionId, !placement.isArchived)}
        >
          {placement.isArchived ? <ArchiveRestoreIcon /> : <ArchiveIcon />}
          {placement.isArchived ? 'Restore from archive' : 'Archive session'}
        </button>
      </div>
    </aside>
  )
}
