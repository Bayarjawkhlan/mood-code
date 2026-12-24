import type { PointerEvent } from 'react'
import { useWorkspace } from '@/features/workspace/store'
import { placeBeside } from './order'
import { keyOfPin, orderPins, threadPinKey } from './pins'
import { startPlaceDrag } from './place-drag'
import { useRail } from './store'
import type { DropMark } from './store'

// The entries above and below it on screen; null at an end.
export type PinSpot = { key: string; above: string | null; below: string | null }

// Every pin, also those a filter or a search leaves out, so they keep their places.
const pinKeysNow = () => {
  const { pinnedWorktrees, pinOrder } = useRail.getState()
  const pins = [
    ...pinnedWorktrees.map((pin) => ({ key: keyOfPin(pin), pinnedAt: pin.pinnedAt })),
    ...useWorkspace
      .getState()
      .threads.flatMap(({ id, pinnedAt }) => (pinnedAt === null ? [] : [{ key: threadPinKey(id), pinnedAt }]))
  ]
  return orderPins(pins, pinOrder).map((pin) => pin.key)
}

const place = (key: string, over: DropMark) =>
  useRail.getState().placePins(placeBeside(pinKeysNow(), key, over.id, over.side))

export const stepPin = ({ key, above, below }: PinSpot, step: -1 | 1) => {
  const over = step === -1 ? above : below
  if (over !== null) place(key, { id: over, side: step === -1 ? 'before' : 'after' })
}

export const startPinDrag = (event: PointerEvent, key: string) =>
  startPlaceDrag(event, {
    id: key,
    attribute: 'data-pin-key',
    canLandOn: () => true,
    onMark: useRail.getState().markPin,
    onPlace: (over) => place(key, over)
  })
