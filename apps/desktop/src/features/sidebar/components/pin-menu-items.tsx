import { Trans } from '@lingui/react/macro'
import type { MadeWorktree } from '@/features/workspace/types'
import { MoveDownIcon, MoveUpIcon, PinIcon, PinOffIcon } from 'lucide-react'
import { stepPin } from '../pin-place'
import type { PinSpot } from '../pin-place'
import { keyOfPin } from '../pins'
import { useRail } from '../store'
import type { MenuParts } from './menu-parts'

type PinWorktreeItemProps = Pick<MenuParts, 'Item'> & { projectId: string; worktree: MadeWorktree | null }

export const PinWorktreeItem = ({ Item, projectId, worktree }: PinWorktreeItemProps) => {
  const key = keyOfPin({ projectId, worktree })
  const isPinned = useRail((state) => state.pinnedWorktrees.some((pin) => keyOfPin(pin) === key))
  const pinWorktree = useRail((state) => state.pinWorktree)
  const unpinWorktree = useRail((state) => state.unpinWorktree)

  return (
    <Item onSelect={() => (isPinned ? unpinWorktree : pinWorktree)(projectId, worktree)}>
      {isPinned ? <PinOffIcon /> : <PinIcon />}
      {worktree ? (
        isPinned ? (
          <Trans>Unpin worktree</Trans>
        ) : (
          <Trans>Pin worktree</Trans>
        )
      ) : isPinned ? (
        <Trans>Unpin project folder</Trans>
      ) : (
        <Trans>Pin project folder</Trans>
      )}
    </Item>
  )
}

export const PinMoveItems = ({ Item, spot }: Pick<MenuParts, 'Item'> & { spot: PinSpot }) => (
  <>
    <Item disabled={spot.above === null} onSelect={() => stepPin(spot, -1)}>
      <MoveUpIcon />
      <Trans>Move up</Trans>
    </Item>
    <Item disabled={spot.below === null} onSelect={() => stepPin(spot, 1)}>
      <MoveDownIcon />
      <Trans>Move down</Trans>
    </Item>
  </>
)
