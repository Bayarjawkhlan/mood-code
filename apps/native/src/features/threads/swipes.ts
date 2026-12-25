import type { RowSettings, SwipeAction } from '@/connection/row-settings'

export type SwipePlace = 'list' | 'inbox'

type Allows = { settle: boolean; snooze: boolean; pin: boolean; settled: boolean }

export type RowSwipes = { buttons: SwipeAction[]; full: SwipeAction | null }

type SwipeSettings = Pick<RowSettings, 'swipeFirst' | 'swipeSecond' | 'swipeFull'>

// What is in the Inbox leaves it when it is read, so there Settle and Mark as read change places.
function inPlace(action: SwipeAction, place: SwipePlace): SwipeAction {
  if (place === 'list') return action
  return action === 'settle' ? 'read' : action === 'read' ? 'settle' : action
}

export function rowSwipes(settings: SwipeSettings, allows: Allows, place: SwipePlace): RowSwipes {
  if (allows.settled && allows.settle && place === 'list') return { buttons: ['settle'], full: 'settle' }
  const isAllowed = (action: SwipeAction) => action === 'read' || allows[action]
  const wanted = [settings.swipeFirst, settings.swipeSecond].map((action) => inPlace(action, place)).filter(isAllowed)
  const buttons: SwipeAction[] = wanted.length === 0 ? ['read'] : wanted
  if (settings.swipeFull === 'none') return { buttons, full: null }
  const full = inPlace(settings.swipeFull, place)
  return { buttons, full: isAllowed(full) ? full : 'read' }
}

// Two buttons that do the same would waste one, so they change places instead.
export function chooseSwipe(settings: SwipeSettings, slot: 'swipeFirst' | 'swipeSecond', action: SwipeAction) {
  const other = slot === 'swipeFirst' ? 'swipeSecond' : 'swipeFirst'
  return settings[other] === action ? { [slot]: action, [other]: settings[slot] } : { [slot]: action }
}
