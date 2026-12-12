import { describe, expect, it } from 'vitest'
import { EMPTY_SERVER, isServerReady, parsePairs, splitArgs, targetOf, toServer } from './server-form'

describe('add server form', () => {
  it('reads env and header lines', () => {
    expect(parsePairs('API_KEY=abc=def\n\nbad line\n=skip', '=')).toEqual({ API_KEY: 'abc=def' })
    expect(parsePairs('Authorization: Bearer x', ':')).toEqual({ Authorization: 'Bearer x' })
  })

  it('splits arguments and keeps quoted words together', () => {
    expect(splitArgs('-y @playwright/mcp@latest --root "My Folder"')).toEqual([
      '-y',
      '@playwright/mcp@latest',
      '--root',
      'My Folder'
    ])
  })

  it('builds a stdio or http server and checks it is complete', () => {
    const stdio = { ...EMPTY_SERVER, name: 'play', command: 'npx', args: '-y pkg', env: 'A=1' }
    expect(toServer(stdio)).toEqual({
      name: 'play',
      transport: 'stdio',
      command: 'npx',
      args: ['-y', 'pkg'],
      url: null,
      env: { A: '1' },
      headers: {}
    })
    expect(targetOf(toServer(stdio))).toBe('npx -y pkg')
    expect(isServerReady(stdio)).toBe(true)
    expect(isServerReady({ ...EMPTY_SERVER, name: 'docs', transport: 'http', url: 'ftp://x' })).toBe(false)
    expect(isServerReady({ ...EMPTY_SERVER, name: 'my docs', command: 'x' })).toBe(false)
  })
})
