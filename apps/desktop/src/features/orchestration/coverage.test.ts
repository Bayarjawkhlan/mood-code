import { expect, it } from 'vitest'
import { toolCoverage } from './coverage'

it('says why an agent’s threads do not get the tools', () => {
  expect(toolCoverage('claude', { state: 'authenticated' })).toBe('yes')
  expect(toolCoverage('claude', undefined)).toBe('checking')
  expect(toolCoverage('codex', { state: 'notSignedIn' })).toBe('notSignedIn')
  expect(toolCoverage('gemini', { state: 'notInstalled' })).toBe('notInstalled')
  expect(toolCoverage('opencode', { state: 'authenticated' })).toBe('sharedServer')
})
