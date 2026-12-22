import { expect, it } from 'vitest'
import { onceLedger } from './once'

const TIMEOUT = 1000

const setup = () => {
  const ledger = onceLedger<number>(TIMEOUT)
  let made = 0
  const call = (key: string, isNamed: boolean, now: number) =>
    ledger.run(key, isNamed, now, () => {
      made += 1
      return Promise.resolve(made)
    })
  return { ledger, call }
}

it('gives a named retry the first result, also while the first is still being made', async () => {
  const { call } = setup()
  expect(await Promise.all([call('a', true, 0), call('a', true, 1), call('b', true, 1)])).toEqual([1, 1, 2])
})

it('takes two equal calls without a name as two sub-threads', async () => {
  const { call } = setup()
  expect(await Promise.all([call('a', false, 0), call('a', false, 1)])).toEqual([1, 2])
})

it('takes an equal call after a timeout as a retry', async () => {
  const { ledger, call } = setup()
  const first = call('a', false, 0)
  expect(await call('a', false, TIMEOUT)).toBe(await first)
  ledger.settle('a', false)
  expect(await call('a', false, TIMEOUT + 1)).toBe(1)
  ledger.settle('a', true)
  expect(await call('a', false, TIMEOUT + 2)).toBe(2)
})
