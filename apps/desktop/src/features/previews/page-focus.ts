const PAGE_FRAME = 'iframe[data-page-frame]'
const TAB_MS = 500
// As long as a browser counts a key press as the person being active.
const ACTIVE_MS = 5_000
const MAX_GRABS = 3

// Missing in the web view of older systems.
export const isPersonActive = () => (navigator as Partial<Navigator>).userActivation?.isActive ?? true

type Moment = {
  now: number
  lastKey: string | null
  lastKeyAt: number
  isOver: boolean
  // When the pointer last moved in the app outside every page.
  movedAt: number
  isActive: boolean
}

// The frame's own word is worth nothing here. A press inside it makes this window active too, but so does typing in the
// app, so after typing the pointer must have come onto the frame since.
export const mayTakeFocus = ({ now, lastKey, lastKeyAt, isOver, movedAt, isActive }: Moment) => {
  if (lastKey === 'Tab' && now - lastKeyAt < TAB_MS) return true
  return isOver && isActive && (movedAt > lastKeyAt || now - lastKeyAt > ACTIVE_MS)
}

export const guardPageFocus = () => {
  const controller = new AbortController()
  const { signal } = controller
  const grabs = new WeakMap<Element, number>()
  let back: HTMLElement | null = null
  let allowed: Element | null = null
  let movedAt = Number.NEGATIVE_INFINITY
  let lastKey: string | null = null
  let lastKeyAt = Number.NEGATIVE_INFINITY

  const check = () => {
    const frame = document.activeElement
    if (!(frame instanceof HTMLIFrameElement) || !frame.matches(PAGE_FRAME) || frame === allowed) return
    const moment = {
      now: performance.now(),
      lastKey,
      lastKeyAt,
      // WebKit sends no pointer event to the frame's own element.
      isOver: frame.matches(':hover'),
      movedAt,
      isActive: isPersonActive()
    }
    if (mayTakeFocus(moment)) {
      allowed = frame
      return
    }
    const count = (grabs.get(frame) ?? 0) + 1
    grabs.set(frame, count)
    if (count >= MAX_GRABS) frame.inert = true
    frame.blur()
    if (back?.isConnected) back.focus({ preventScroll: true })
  }

  document.addEventListener(
    'focusin',
    ({ target }) => {
      if (!(target instanceof HTMLElement) || target.matches(PAGE_FRAME)) return
      back = target
      allowed = null
    },
    { signal, capture: true }
  )
  document.addEventListener('pointerdown', () => (allowed = null), { signal, capture: true })
  document.addEventListener(
    'pointermove',
    ({ target }) => {
      if (!(target instanceof Element && target.matches(PAGE_FRAME))) movedAt = performance.now()
    },
    { signal, capture: true, passive: true }
  )
  window.addEventListener(
    'keydown',
    ({ key }) => {
      lastKey = key
      lastKeyAt = performance.now()
    },
    { signal, capture: true }
  )
  // The only event the app gets when the focus goes into a frame of another origin.
  window.addEventListener('blur', () => setTimeout(check), { signal })
  return () => controller.abort()
}
