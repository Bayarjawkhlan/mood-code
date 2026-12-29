import { beforeEach, expect, it, vi } from 'vitest'
import { useTour } from './store'

beforeEach(() => useTour.getState().end())

it('goes on with what the setup had planned when it is finished', () => {
  const next = vi.fn()
  useTour.getState().start(next)
  useTour.getState().finish()
  expect(next).toHaveBeenCalledOnce()
  expect(useTour.getState().isOpen).toBe(false)
  useTour.getState().finish()
  expect(next).toHaveBeenCalledOnce()
})

it('drops the plan when something else closes it, such as quitting', () => {
  const next = vi.fn()
  useTour.getState().start(next)
  useTour.getState().end()
  useTour.getState().finish()
  expect(next).not.toHaveBeenCalled()
})
