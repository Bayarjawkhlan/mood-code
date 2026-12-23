export const cardOf = (jobId: string) => document.querySelector<HTMLElement>(`[data-job-card="${CSS.escape(jobId)}"]`)

const FOCUSABLE = 'a[href], button, input, select, textarea, [contenteditable="true"], [tabindex]:not([tabindex="-1"])'

const LAYER = '[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"], [data-sonner-toaster]'

const OPEN_DIALOG = '[role="dialog"][data-state="open"], [role="alertdialog"][data-state="open"]'

// Longer than a menu takes to close: it gives the focus to a button that may be gone with its card.
const FOLLOW_MS = 700

let turn = 0

const isFree = (active: Element | null) =>
  active === null ||
  active === document.body ||
  !active.isConnected ||
  active.closest('[role="menu"], [data-sonner-toaster], [data-job-card]') !== null

// A moved card is drawn again in another column, and a closing menu or toast takes the focus late. So this holds on
// for a moment, and lets go as soon as the user does something or a dialog opens.
const hold = (find: () => HTMLElement | null) => {
  turn += 1
  const mine = turn
  const until = performance.now() + FOLLOW_MS
  let hasLanded = false
  const step = () => {
    if (mine !== turn || document.querySelector(OPEN_DIALOG)) return
    const target = find()
    const active = document.activeElement
    if (target && active !== target && document.querySelector('[role="menu"][data-state="open"]') === null) {
      if (hasLanded && !isFree(active)) return
      hasLanded = true
      target.scrollIntoView({ block: 'nearest', inline: 'nearest' })
      target.focus({ preventScroll: true })
    }
    if (performance.now() < until) requestAnimationFrame(step)
  }
  requestAnimationFrame(step)
}

const letGo = () => {
  turn += 1
}

const buttonOf = (jobId: string) => cardOf(jobId)?.querySelector<HTMLElement>('[data-job-button]') ?? null

const openPanel = () => document.querySelector<HTMLElement>('[data-job-panel]')

export const focusCard = (jobId: string) => hold(() => buttonOf(jobId))

type Place = { element: HTMLElement; jobId: string | null }

let place: Place | null = null

// The panel lies over the board, so what moves under it does not take the focus from it.
export const focusFirstOf = ({ ids, column }: { ids: ReadonlyArray<string>; column: string }) => {
  // The card it was on may be the deleted one.
  place = null
  hold(() => {
    const [card] = ids.flatMap((id) => buttonOf(id) ?? [])
    return openPanel() ?? card ?? document.querySelector<HTMLElement>(`[data-board-column="${column}"]`)
  })
}

const remember = ({ target }: Event) => {
  const element = target instanceof Element ? target.closest<HTMLElement>(FOCUSABLE) : null
  if (!element || element.closest(LAYER)) return
  place = { element, jobId: element.closest<HTMLElement>('[data-job-card]')?.dataset.jobCard ?? null }
}

export const lastPlace = () => place?.element ?? null

// WebKit does not focus a button that is clicked, so what was pressed counts too.
export const watchPlace = () => {
  document.addEventListener('focusin', remember)
  document.addEventListener('pointerdown', letGo, true)
  document.addEventListener('pointerdown', remember, true)
  document.addEventListener('keydown', letGo, true)
  return () => {
    letGo()
    place = null
    document.removeEventListener('focusin', remember)
    document.removeEventListener('pointerdown', letGo, true)
    document.removeEventListener('pointerdown', remember, true)
    document.removeEventListener('keydown', letGo, true)
  }
}

// Called after the board was drawn: a card that was moved while it had the focus gets it back where it is now.
export const followMoved = () => {
  if (place?.jobId == null || place.element.isConnected || !isFree(document.activeElement)) return
  focusCard(place.jobId)
}

// After a dialog or a page over the board: back to what opened it, or to the card when that is gone.
export const focusOpener = (opener: HTMLElement | null, jobId: string) => {
  const isOnCard = opener?.closest('[data-job-card]') !== null
  hold(() => (opener?.isConnected && !isOnCard ? opener : (openPanel() ?? buttonOf(jobId))))
}
