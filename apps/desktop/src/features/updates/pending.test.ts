import { describe, expect, it } from 'vitest'
import { pendingUpdate } from './pending'

const update = { version: '0.4.0', currentVersion: '0.3.0', notes: null, date: null }

describe('pendingUpdate', () => {
  it('shows nothing before an update is found', () => {
    expect(pendingUpdate({ kind: 'idle' }, '')).toBeNull()
    expect(pendingUpdate({ kind: 'upToDate', checkedAt: 0 }, '')).toBeNull()
    expect(pendingUpdate({ kind: 'error', message: 'offline', step: 'check', update: null }, '')).toBeNull()
  })

  it('shows a found, downloading, ready or failed update', () => {
    expect(pendingUpdate({ kind: 'available', update }, '')).toBe(update)
    expect(pendingUpdate({ kind: 'downloading', update, downloaded: 1, total: 2 }, '')).toBe(update)
    expect(pendingUpdate({ kind: 'ready', update }, '')).toBe(update)
    expect(pendingUpdate({ kind: 'error', message: 'disk full', step: 'download', update }, '')).toBe(update)
  })

  it('hides a skipped version', () => {
    expect(pendingUpdate({ kind: 'ready', update }, '0.4.0')).toBeNull()
  })
})
