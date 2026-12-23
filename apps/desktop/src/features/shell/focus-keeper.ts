const FOCUSABLE =
  'a[href], button, input, select, textarea, [contenteditable="true"], [tabindex]:not([tabindex="-1"], [role="region"])'

const LAYER =
  '[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"], [data-radix-popper-content-wrapper], [data-sonner-toaster]'

const OPEN_LAYER = '[role="dialog"][data-state="open"], [role="alertdialog"][data-state="open"]'

const LANDMARK = 'main, aside, nav'

// Long enough for a page to replace the one before it, and for a new page to focus a field of its own.
const SETTLE_MS = 60

// The members nearest to one that is gone: those after it first, then those before it, going back.
export const nearestFirst = <T>(around: ReadonlyArray<T>, gone: T) => {
  const at = around.indexOf(gone)
  return at === -1 ? [] : [...around.slice(at + 1), ...around.slice(0, at).reverse()]
}

type Place = { element: HTMLElement; ancestors: Array<HTMLElement>; around: Array<HTMLElement> }

const placeOf = (element: HTMLElement): Place => {
  const landmark = element.closest<HTMLElement>(LANDMARK)
  const ancestors: Array<HTMLElement> = []
  for (let parent = element.parentElement; parent && landmark?.contains(parent); parent = parent.parentElement)
    ancestors.push(parent)
  return { element, ancestors, around: [...(landmark?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? [])] }
}

const canFocus = (element: HTMLElement | null) => {
  if (!element?.isConnected) return false
  element.focus({ preventScroll: true })
  return document.activeElement === element
}

// Never on a neighbour itself: after Approve removes its card, the next Enter or Space would answer the card below it.
const restAt = (start: HTMLElement) => {
  for (let element: HTMLElement | null = start; element && element !== document.body; element = element.parentElement) {
    if (element.matches(FOCUSABLE)) continue
    if (canFocus(element)) return
    const place = element
    place.tabIndex = -1
    if (canFocus(place)) {
      place.style.outline = 'none'
      const leave = () => {
        place.removeAttribute('tabindex')
        place.style.outline = ''
      }
      place.addEventListener('blur', leave, { once: true })
      return
    }
    place.removeAttribute('tabindex')
  }
}

const restore = ({ element, ancestors, around }: Place) => {
  if (canFocus(element)) return
  const nearest = nearestFirst(around, element)
  const main = document.querySelector<HTMLElement>('main')
  for (const area of [...ancestors, main]) {
    if (!area?.isConnected) continue
    if (canFocus(area.querySelector<HTMLElement>('[data-focus-home]'))) return
    const next = nearest.find((other) => other.isConnected && area.contains(other))
    return restAt(next?.parentElement ?? area)
  }
}

// A dialog without a trigger, a deleted row and a replaced page all drop the focus on the body, where the keyboard and
// a screen reader start again from the top. This puts it back where the person was, or on what is nearest to it.
export const watchLostFocus = () => {
  let current: HTMLElement | null = null
  let place: Place | null = null
  let timer: ReturnType<typeof setTimeout> | undefined

  const remember = (target: EventTarget | null) => {
    const element = target instanceof Element ? target.closest<HTMLElement>(FOCUSABLE) : null
    if (!element) return
    current = element
    if (!element.closest(LAYER)) place = placeOf(element)
  }

  const isLost = () =>
    current !== null &&
    !current.isConnected &&
    (document.activeElement === null || document.activeElement === document.body) &&
    document.querySelector(OPEN_LAYER) === null

  const handleFocus = (event: FocusEvent) => remember(event.target)
  // WebKit does not focus a clicked button.
  const handlePointer = (event: PointerEvent) => remember(event.target)

  const observer = new MutationObserver(() => {
    if (timer !== undefined || !isLost()) return
    timer = setTimeout(() => {
      timer = undefined
      if (!isLost()) return
      current = null
      if (place) restore(place)
    }, SETTLE_MS)
  })
  observer.observe(document.body, { childList: true, subtree: true })
  document.addEventListener('focusin', handleFocus)
  document.addEventListener('pointerdown', handlePointer, true)
  return () => {
    clearTimeout(timer)
    observer.disconnect()
    document.removeEventListener('focusin', handleFocus)
    document.removeEventListener('pointerdown', handlePointer, true)
  }
}
