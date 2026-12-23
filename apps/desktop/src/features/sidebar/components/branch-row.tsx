import { plural } from '@lingui/core/macro'
import { Trans, useLingui } from '@lingui/react/macro'
import { memo, useEffect, useState } from 'react'
import { StatusRing } from '@/components/status-ring'
import { ContextMenu, ContextMenuContent, ContextMenuTrigger } from '@/components/ui/context-menu'
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { revealInFinder } from '@/features/files/utils'
import { useNewThread } from '@/features/new-thread/store'
import { IconTooltip } from '@/features/shortcuts/components/icon-button'
import { AgentLogo } from '@/features/threads/components/agent-logo'
import { useApprovals, useQuestions } from '@/features/threads/store'
import { ProjectAvatar } from '@/features/workspace/components/project-avatar'
import { useWorkspace } from '@/features/workspace/store'
import type { Project } from '@/features/workspace/types'
import { settleThread } from '@/features/workspace/utils'
import { useWorktreeDialog } from '@/features/worktrees/store'
import { worktreeTarget } from '@/features/worktrees/targets'
import { ipc } from '@/lib/ipc'
import { cn } from '@/lib/utils'
import {
  CheckIcon,
  ChevronRightIcon,
  EllipsisIcon,
  FolderOpenIcon,
  GitBranchIcon,
  HouseIcon,
  PlusIcon,
  SquareTerminalIcon,
  Trash2Icon
} from 'lucide-react'
import { startPinDrag } from '../pin-place'
import type { PinSpot } from '../pin-place'
import { isAfterPlaceDrag } from '../place-drag'
import { useRail } from '../store'
import { summaryRing } from '../tree'
import type { BranchNode } from '../tree'
import { copyToClipboard, openTerminalAt } from '../utils'
import { CONTEXT_PARTS, DROPDOWN_PARTS } from './menu-parts'
import type { MenuParts } from './menu-parts'
import { PinMoveItems, PinWorktreeItem } from './pin-menu-items'
import { RailThreadRow } from './rail-thread-row'

// `spot` is set in the Pinned section, which names the project too.
type BranchGroupProps = { node: BranchNode; project: Project; now: number; spot?: PinSpot }

export const BranchGroup = memo(({ node, project, now, spot }: BranchGroupProps) => {
  const isFolded = useRail((state) => state.foldedBranches.includes(node.key))

  return (
    <div className='flex flex-col gap-px'>
      <BranchRow node={node} project={project} isFolded={isFolded} spot={spot} />
      {!isFolded && node.rows.length === 0 ? (
        <p className='flex h-8 shrink-0 items-center truncate pl-8 text-[12px] text-muted-foreground'>
          <Trans>No open threads</Trans>
        </p>
      ) : null}
      {isFolded
        ? null
        : node.rows.map(({ thread, depth }) => (
            <RailThreadRow key={thread.id} thread={thread} now={now} depth={depth + 1} bucket='active' />
          ))}
    </div>
  )
})

BranchGroup.displayName = 'BranchGroup'

// The project folder has no saved branch, so it is read again when a turn ends or the window comes back to the front.
const useCheckedOutBranch = (root: string | null, changedAt: number) => {
  const [branch, setBranch] = useState<string | null>(null)

  useEffect(() => {
    if (root === null) return
    let isLive = true
    const read = () =>
      void ipc.gitBranches(root).then(
        (branches) => isLive && setBranch(branches.current),
        () => isLive && setBranch(null)
      )
    read()
    window.addEventListener('focus', read)
    return () => {
      isLive = false
      window.removeEventListener('focus', read)
    }
  }, [root, changedAt])

  return branch
}

type BranchRowProps = { node: BranchNode; project: Project; isFolded: boolean; spot: PinSpot | undefined }

const BranchRow = ({ node, project, isFolded, spot }: BranchRowProps) => {
  const { t } = useLingui()
  const toggleBranch = useRail((state) => state.toggleBranch)
  const openNewThread = useNewThread((state) => state.open)
  const approvals = useApprovals((state) => state.byThread)
  const questions = useQuestions((state) => state.byThread)

  const { worktree, rows } = node
  const threads = rows.map((row) => row.thread)
  const isLocal = project.environmentId === undefined
  const endedAt = Math.max(0, ...threads.map((thread) => thread.lastTurnEndedAt ?? 0))
  const homeBranch = useCheckedOutBranch(worktree === null && isLocal ? project.path : null, endedAt)

  const handleNewThread = () =>
    openNewThread(project.id, null, worktree ? { kind: 'existing', worktree } : { kind: 'checkout' })

  const branch = worktree ? worktree.branch : homeBranch
  const label = branch ?? t`Project folder`
  const count = threads.length
  const ring = summaryRing(
    threads,
    (threadId) => (approvals[threadId]?.length ?? 0) + (questions[threadId]?.length ?? 0) > 0
  )
  const threadCount = plural(count, { one: '# thread', other: '# threads' })
  // Another computer starts threads in its own project folder only.
  const canStartHere = isLocal || worktree === null
  const newThreadLabel = worktree ? t`New thread in this worktree` : t`New thread in the project folder`
  const rowLabel = worktree ? t`Worktree ${label}, ${threadCount}` : t`Project folder ${label}, ${threadCount}`
  const agents = [...new Set(threads.map((thread) => thread.agent))]
  const Icon = worktree ? GitBranchIcon : HouseIcon
  const menu = { node, project, branch, canStartHere, spot, onNewThread: handleNewThread }
  const chevron = (
    <ChevronRightIcon
      aria-hidden
      className={cn(
        'pointer-events-none size-4 shrink-0 p-0.5 text-muted-foreground transition-transform',
        !isFolded && 'rotate-90'
      )}
    />
  )
  const name = <span className='pointer-events-none min-w-0 flex-1 truncate font-mono text-[12px]'>{label}</span>
  const statusRing = (
    <StatusRing state={ring} className={cn('pointer-events-none', ring === 'idle' && 'text-muted-foreground')} />
  )
  const actions = (
    <div className='relative hidden items-center gap-0.5 group-focus-within/branch:flex group-hover/branch:flex group-data-[state=open]/branch:flex has-[[aria-haspopup=menu][aria-expanded=true]]:flex'>
      {canStartHere ? (
        <IconTooltip label={newThreadLabel}>
          <button type='button' aria-label={newThreadLabel} onClick={handleNewThread} className='icon-action'>
            <PlusIcon />
          </button>
        </IconTooltip>
      ) : null}
      <DropdownMenu>
        <IconTooltip label={t`Branch options`}>
          <DropdownMenuTrigger asChild>
            <button type='button' aria-label={t`${label} options`} className='icon-action'>
              <EllipsisIcon />
            </button>
          </DropdownMenuTrigger>
        </IconTooltip>
        <DropdownMenuContent align='start' side='right' className='min-w-52'>
          <BranchMenuItems parts={DROPDOWN_PARTS} {...menu} />
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  )
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>
        <div
          className={cn(
            'group/branch relative flex shrink-0 items-center rounded-[3px] pr-1.5 pl-2 text-fg2 hover:bg-raise/60 hover:text-foreground data-[state=open]:bg-raise/60',
            spot ? 'h-12 gap-2.5' : 'h-8 gap-1.5'
          )}
        >
          <button
            type='button'
            aria-expanded={!isFolded}
            aria-label={spot ? `${rowLabel}, ${project.name}` : rowLabel}
            title={label}
            onPointerDown={spot ? (event) => startPinDrag(event, spot.key) : undefined}
            onClick={() => {
              if (!isAfterPlaceDrag()) toggleBranch(node.key)
            }}
            className='absolute inset-0 rounded-[3px] outline-none focus-visible:ring-1 focus-visible:ring-ring'
          />
          {chevron}
          {spot ? (
            <span className='pointer-events-none flex min-w-0 flex-1 flex-col'>
              <span className='flex h-[1lh] min-w-0 items-center gap-2 text-[13px]'>
                <ProjectAvatar project={project} size='sm' />
                {name}
                <span className='pointer-events-auto'>{actions}</span>
                {statusRing}
              </span>
              <span className='flex h-4 min-w-0 items-center gap-2 text-[11px] leading-4 text-muted-foreground'>
                <span aria-hidden className='flex size-4 shrink-0 items-center justify-center'>
                  <Icon className='size-3' />
                </span>
                <span className='flex min-w-0 flex-1 gap-1'>
                  <span className='truncate'>{project.name}</span>
                  <span className='shrink-0'>· {threadCount}</span>
                </span>
                {agents.map((agent) => (
                  <AgentLogo key={agent} agent={agent} className='size-3' />
                ))}
              </span>
            </span>
          ) : (
            <>
              <Icon aria-hidden className='pointer-events-none size-3.5 shrink-0 text-muted-foreground' />
              {name}
              {actions}
              <span
                aria-hidden
                className='pointer-events-none font-mono text-[11px] text-muted-foreground tabular-nums'
              >
                {count}
              </span>
              {statusRing}
            </>
          )}
        </div>
      </ContextMenuTrigger>
      <ContextMenuContent className='min-w-52'>
        <BranchMenuItems parts={CONTEXT_PARTS} {...menu} />
      </ContextMenuContent>
    </ContextMenu>
  )
}

type BranchMenuItemsProps = {
  parts: MenuParts
  node: BranchNode
  project: Project
  branch: string | null
  canStartHere: boolean
  spot: PinSpot | undefined
  onNewThread: () => void
}

const BranchMenuItems = ({
  parts: { Group, Item, Separator },
  node: { worktree, rows },
  project,
  branch,
  canStartHere,
  spot,
  onNewThread
}: BranchMenuItemsProps) => {
  const { t } = useLingui()
  const openWorktreeDialog = useWorktreeDialog((state) => state.open)

  const handleSettleAll = () => {
    for (const { thread } of rows) settleThread(thread.id, true)
  }

  // A pinned worktree stays when its last thread is settled or deleted.
  const handleRemove = () => {
    if (!worktree) return
    const owner = useWorkspace.getState().threads.find((thread) => thread.worktree?.path === worktree.path)
    const { branch } = worktree
    const path = worktreeTarget(worktree) ?? worktree.path
    openWorktreeDialog(
      owner ? { kind: 'delete', threadId: owner.id } : { kind: 'deleteUnused', project, entry: { path, branch } }
    )
  }

  const isLocal = project.environmentId === undefined
  const folder = worktree ? worktree.path : project.path
  return (
    <>
      <Group>
        <Item disabled={!canStartHere} onSelect={onNewThread}>
          <PlusIcon />
          <Trans>New thread here</Trans>
        </Item>
      </Group>
      {isLocal ? (
        <>
          <Separator />
          <Group>
            <PinWorktreeItem Item={Item} projectId={project.id} worktree={worktree} />
            {spot ? <PinMoveItems Item={Item} spot={spot} /> : null}
          </Group>
        </>
      ) : null}
      <Separator />
      <Group>
        <Item disabled={!isLocal} onSelect={() => openTerminalAt(folder, worktree ? folder : project.id)}>
          <SquareTerminalIcon />
          <Trans>Open in terminal</Trans>
        </Item>
        <Item disabled={!isLocal} onSelect={() => revealInFinder(folder)}>
          <FolderOpenIcon />
          <Trans>Reveal in Finder</Trans>
        </Item>
        <Item
          disabled={branch === null}
          onSelect={() => branch !== null && void copyToClipboard(branch, t`Branch name`)}
        >
          <GitBranchIcon />
          <Trans>Copy branch name</Trans>
        </Item>
      </Group>
      <Separator />
      <Group>
        <Item disabled={rows.length === 0} onSelect={handleSettleAll}>
          <CheckIcon />
          <Trans>Settle all threads</Trans>
        </Item>
        {worktree && isLocal ? (
          <Item variant='destructive' onSelect={handleRemove}>
            <Trash2Icon />
            <Trans>Remove worktree…</Trans>
          </Item>
        ) : null}
      </Group>
    </>
  )
}
