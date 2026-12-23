import { beforeEach, expect, it, vi } from 'vitest'
import { openingTop, rememberPlace } from './open-at'

vi.hoisted(() => vi.stubGlobal('document', { documentElement: { style: {} } }))
vi.mock('sonner', () => ({ toast: () => undefined }))

const chat = (scrollTop: number, prompts: Record<string, number>) =>
  ({
    scrollTop,
    getBoundingClientRect: () => ({ top: 0 }),
    querySelectorAll: () =>
      Object.entries(prompts).map(([promptId, top]) => ({
        dataset: { promptId },
        getBoundingClientRect: () => ({ top: top - scrollTop })
      }))
  }) as unknown as HTMLElement

const prompts = { one: 40, two: 900 }

beforeEach(() => rememberPlace('t', chat(0, {}), true))

it('opens a thread where it was left, also when text above has grown', () => {
  rememberPlace('t', chat(950, prompts), false)
  expect(openingTop('t', chat(0, { one: 40, two: 1200 }), 'left')).toBe(1250)
})

it('opens a thread at the very top when it was left there, above the first message', () => {
  rememberPlace('t', chat(0, prompts), false)
  expect(openingTop('t', chat(0, prompts), 'left')).toBe(0)
})

it('opens a thread left at its end, or never left, at the end', () => {
  expect(openingTop('t', chat(0, prompts), 'left')).toBeNull()
  rememberPlace('t', chat(0, prompts), false)
  rememberPlace('t', chat(950, prompts), true)
  expect(openingTop('t', chat(0, prompts), 'left')).toBeNull()
})
