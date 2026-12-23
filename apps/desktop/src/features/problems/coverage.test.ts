import { expect, it } from 'vitest'
import { coverageOf, errorsToKeep } from './coverage'
import type { Problem } from './types'

const cargo = (folder: string, gap: 'failed' | null = null) => ({ tool: 'cargo check', folder, gap })
const tsc = (folder: string, gap: 'needsBuild' | null = null) => ({ tool: 'tsc', folder, gap })

it('counts a file as looked at when every run around it finished', () => {
  expect(coverageOf([cargo('/p')], '/p/src/a.rs')).toBe('fully')
  expect(coverageOf([cargo('/p', 'failed')], '/p/src/a.rs')).toBe('partly')
  expect(coverageOf([tsc('/p'), tsc('/p/app', 'needsBuild')], '/p/app/a.ts')).toBe('partly')
  expect(coverageOf([tsc('/p'), tsc('/p/app', 'needsBuild')], '/p/b.ts')).toBe('fully')
})

it('knows files of no tool, and files a config names outside its folder', () => {
  expect(coverageOf([tsc('/p')], '/p/src/a.rs')).toBe('not')
  expect(coverageOf([tsc('/p/app')], '/p/shared/a.ts')).toBe('fully')
  expect(coverageOf([tsc('/p/app', 'needsBuild')], '/p/shared/a.ts')).toBe('partly')
})

it('keeps errors only until there are newer ones', () => {
  const problem = (severity: Problem['severity']): Problem => ({
    line: 1,
    column: 0,
    length: 1,
    severity,
    message: severity,
    code: null
  })
  const before = [problem('error'), problem('warning')]
  expect(errorsToKeep(before, [problem('warning')])).toEqual([problem('error')])
  expect(errorsToKeep(before, [problem('error')])).toEqual([])
})
