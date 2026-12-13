import { describe, expect, it } from 'vitest'
import { fullPageOfPath } from './pages'

describe('fullPageOfPath', () => {
  it('finds a full page and its sub-routes', () => {
    expect(fullPageOfPath('/schedules')).toBe('schedules')
    expect(fullPageOfPath('/schedules/abc')).toBe('schedules')
    expect(fullPageOfPath('/memory')).toBe('memory')
    expect(fullPageOfPath('/inbox')).toBe('inbox')
    expect(fullPageOfPath('/pull-requests')).toBe('pullRequests')
    expect(fullPageOfPath('/usage')).toBe('usage')
    expect(fullPageOfPath('/settings')).toBe('settings')
    expect(fullPageOfPath('/bots/b1')).toBe('bot')
  })

  it('leaves workspace routes alone', () => {
    expect(fullPageOfPath('/')).toBeNull()
    expect(fullPageOfPath('/threads/schedules')).toBeNull()
    expect(fullPageOfPath('/skillset')).toBeNull()
    expect(fullPageOfPath('/botsy')).toBeNull()
  })
})
