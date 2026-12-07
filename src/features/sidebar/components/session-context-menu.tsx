import { useNavigate, useParams } from '@tanstack/react-router'
import {
  AlarmClockIcon,
  ArchiveIcon,
  CheckIcon,
  Columns2Icon,
  FolderIcon,
  GitBranchIcon,
  GitForkIcon,
  PinIcon,
  PinOffIcon,
  RotateCcwIcon,
  Settings2Icon,
  Trash2Icon
} from 'lucide-react'
import { useState } from 'react'

import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
  ContextMenuTrigger
} from '@/components/ui/context-menu'
import { useCapabilities } from '@/features/models/store'
import { forkSession } from '@/features/sessions/utils'
import { useSettings, useSettingsDialog } from '@/features/settings/store'
import { useSplits } from '@/features/splits/store'
import { useCanOpenInSplit } from '@/features/splits/utils'
import { SNOOZE_OPTIONS } from '@/features/workspace/constants'
import { useWorkspace } from '@/features/workspace/store'
import type { Session } from '@/features/workspace/types'
import { setSessionArchived, setSessionPinned, settleSession, snoozeSession } from '@/features/workspace/utils'
import { ipc } from '@/lib/ipc'

import { copyToClipboard, requestDeleteSession } from '../utils'
import { DeleteSessionDialog } from './delete-session-dialog'

type SessionContextMenuProps = { session: Session; children: React.ReactNode }

export const SessionContextMenu = ({ session, children }: SessionContextMenuProps) => {
  const params = useParams({ strict: false })
  const navigate = useNavigate()

  const projectPath = useWorkspace(
    (state) => state.projects.find((project) => project.id === session.projectId)?.path ?? null
  )
  const openInSplit = useSplits((state) => state.openInSplit)
  const canOpenInSplit = useCanOpenInSplit(session.id)
  const openProjectSettings = useSettingsDialog((state) => state.openProject)
  const confirmsDelete = useSettings((state) => state.confirmDeleteSession)
  const canFork = useCapabilities(session.agent)?.fork === true

  const [branch, setBranch] = useState<string | null>(null)
  const [deleting, setDeleting] = useState(false)

  const root = session.projectId === null ? session.scratchPath : projectPath

  const handleOpenChange = (open: boolean) => {
    if (!open) return
    setBranch(null)
    if (root === null) return
    ipc
      .gitBranches(root)
      .then((branches) => setBranch(branches.current))
      .catch(() => setBranch(null))
  }

  const handleOpenInSplit = () => {
    openInSplit(session.id)
    // On a session page the splits view moves the URL to the new split itself.
    if (params.sessionId === undefined) {
      void navigate({ to: '/sessions/$sessionId', params: { sessionId: session.id } })
    }
  }

  const handleFork = async () => {
    const forkId = await forkSession(session.id, null)
    if (forkId) void navigate({ to: '/sessions/$sessionId', params: { sessionId: forkId } })
  }

  const isSettled = session.settledAt !== null
  const isPinned = session.pinnedAt !== null && !isSettled
  return (
    <>
      <ContextMenu onOpenChange={handleOpenChange}>
        <ContextMenuTrigger asChild>{children}</ContextMenuTrigger>
        <ContextMenuContent className="min-w-48">
          <ContextMenuItem disabled={!canOpenInSplit} onSelect={handleOpenInSplit}>
            <Columns2Icon />
            Open in split
          </ContextMenuItem>
          <ContextMenuItem disabled={root === null} onSelect={() => root && void copyToClipboard(root, 'Path')}>
            <FolderIcon />
            Copy path
          </ContextMenuItem>
          <ContextMenuItem
            disabled={branch === null}
            onSelect={() => branch && void copyToClipboard(branch, 'Branch name')}
          >
            <GitBranchIcon />
            Copy branch
          </ContextMenuItem>
          <ContextMenuItem
            disabled={session.projectId === null}
            onSelect={() => session.projectId && openProjectSettings(session.projectId)}
          >
            <Settings2Icon />
            Project settings…
          </ContextMenuItem>
          <ContextMenuSeparator />
          <ContextMenuItem onSelect={() => setSessionPinned(session.id, !isPinned)}>
            {isPinned ? <PinOffIcon /> : <PinIcon />}
            {isPinned ? 'Unpin session' : 'Pin session'}
          </ContextMenuItem>
          {canFork ? (
            <ContextMenuItem disabled={session.externalId === null} onSelect={() => void handleFork()}>
              <GitForkIcon />
              Fork session
            </ContextMenuItem>
          ) : null}
          <ContextMenuSub>
            <ContextMenuSubTrigger>
              <AlarmClockIcon />
              Snooze
            </ContextMenuSubTrigger>
            <ContextMenuSubContent className="min-w-44">
              {SNOOZE_OPTIONS.map((option) => (
                <ContextMenuItem
                  key={option.id}
                  onSelect={() => snoozeSession(session.id, option.id)}
                >
                  {option.label}
                </ContextMenuItem>
              ))}
            </ContextMenuSubContent>
          </ContextMenuSub>
          <ContextMenuItem onSelect={() => settleSession(session.id, !isSettled)}>
            {isSettled ? <RotateCcwIcon /> : <CheckIcon />}
            {isSettled ? 'Restore' : 'Settle'}
          </ContextMenuItem>
          <ContextMenuSeparator />
          <ContextMenuItem
            disabled={session.turnStartedAt !== null}
            onSelect={() => setSessionArchived(session.id, true)}
          >
            <ArchiveIcon />
            Archive session
          </ContextMenuItem>
          <ContextMenuItem
            variant="destructive"
            onSelect={() => requestDeleteSession(session.id, () => setDeleting(true))}
          >
            <Trash2Icon />
            {confirmsDelete ? 'Delete session…' : 'Delete session'}
          </ContextMenuItem>
        </ContextMenuContent>
      </ContextMenu>
      <DeleteSessionDialog session={session} open={deleting} onOpenChange={setDeleting} />
    </>
  )
}
