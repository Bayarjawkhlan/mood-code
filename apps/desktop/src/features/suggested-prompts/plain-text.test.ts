import { expect, it } from 'vitest'
import { sameKey } from './plain-text'

declare const process: { cpuUsage: (since?: { user: number; system: number }) => { user: number; system: number } }

it('takes texts that differ in case, spacing or a final mark as the same', () => {
  expect(sameKey('  Fix  the\nlist!? ')).toBe(sameKey('fix the list'))
  expect(sameKey('fix a.b')).not.toBe(sameKey('fix a'))
  expect(sameKey('...')).toBe('')
})

it('reads a long pasted log in no time', () => {
  const before = process.cpuUsage()
  sameKey(`${'.'.repeat(200_000)}x`)
  sameKey(`x${' '.repeat(200_000)}`)
  expect(process.cpuUsage(before).user / 1000).toBeLessThan(700)
})
