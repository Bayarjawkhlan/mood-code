import '@/lib/page-stub'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const saveDoc = vi.fn()
let composing = false
let focused: string | null = '/p/a.ts'
vi.mock('./buffers', () => ({
  focusedDoc: () => focused,
  isComposing: () => composing,
  onEdit: () => undefined,
  onMove: () => undefined,
  saveDoc
}))
vi.mock('@/features/excerpts/views', () => ({ isComposingIn: () => false }))

const events = new Map<string, () => void>()
const addEventListener = (type: string, handler: () => void) => void events.set(type, handler)
let hasFocus = true
Object.assign(window, { addEventListener })
Object.assign(document, { addEventListener, activeElement: null, hasFocus: () => hasFocus })

const { useSettings } = await import('@/features/settings/store')
const { startAutoSave } = await import('./auto-save')
startAutoSave()

beforeEach(async () => {
  vi.useFakeTimers()
  composing = false
  focused = '/p/a.ts'
  hasFocus = true
  useSettings.setState({ autoSave: 'focus' })
  events.get('focusin')?.()
  await vi.advanceTimersByTimeAsync(1)
  saveDoc.mockClear()
})

describe('leaving a file', () => {
  it('saves and tidies it', () => {
    events.get('blur')?.()
    expect(saveDoc).toHaveBeenCalledWith('/p/a.ts', 'left')
  })

  it('waits for the word an input method is composing', async () => {
    composing = true
    hasFocus = false
    events.get('blur')?.()
    await vi.advanceTimersByTimeAsync(5000)
    expect(saveDoc).not.toHaveBeenCalled()
    composing = false
    await vi.advanceTimersByTimeAsync(1000)
    expect(saveDoc).toHaveBeenCalledWith('/p/a.ts', 'left')
  })

  it('does not save as left when the user came back meanwhile', async () => {
    composing = true
    events.get('blur')?.()
    composing = false
    await vi.advanceTimersByTimeAsync(1000)
    expect(saveDoc).not.toHaveBeenCalled()
  })
})
