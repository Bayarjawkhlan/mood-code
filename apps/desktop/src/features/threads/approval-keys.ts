import { APPROVAL_KEYS_WAIT_MS } from './constants'

type Press = Pick<globalThis.KeyboardEvent, 'key' | 'repeat' | 'shiftKey' | 'metaKey' | 'ctrlKey' | 'altKey'>

export const digitOf = ({ key, metaKey, ctrlKey, altKey }: Omit<Press, 'repeat' | 'shiftKey'>) =>
  !metaKey && !ctrlKey && !altKey && /^[1-9]$/.test(key) ? Number(key) - 1 : null

export const sendsReason = ({ key, shiftKey, metaKey, ctrlKey }: Omit<Press, 'repeat' | 'altKey'>) =>
  key === 'Enter' && (!shiftKey || metaKey || ctrlKey)

// The panel takes the focus as it appears, so a key meant for what was there before must not answer it.
export const isStrayAnswer = (press: Press, isInReason: boolean, shownForMs: number) => {
  if (!press.repeat && shownForMs >= APPROVAL_KEYS_WAIT_MS) return false
  if (isInReason) return sendsReason(press)
  return press.key === 'Enter' || press.key === ' ' || digitOf(press) !== null
}
