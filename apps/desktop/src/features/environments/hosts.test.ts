import { describe, expect, it } from 'vitest'
import type { SshHost } from '@/lib/ipc'
import { matchSshHosts, parsePort } from './hosts'

const host = (alias: string, hostName: string | null = null): SshHost => ({ alias, hostName, user: null, port: null })

describe('matchSshHosts', () => {
  const hosts = [host('studio', '192.168.1.20'), host('pi', 'raspberry.local'), host('build-box')]

  it('lists every host for an empty query and filters by alias, then host name', () => {
    expect(matchSshHosts(hosts, '').map((item) => item.alias)).toEqual(['studio', 'pi', 'build-box'])
    expect(matchSshHosts(hosts, 'BU').map((item) => item.alias)).toEqual(['build-box'])
    expect(matchSshHosts(hosts, 'raspberry').map((item) => item.alias)).toEqual(['pi'])
  })

  it('stops suggesting once an alias is typed in full', () => {
    expect(matchSshHosts(hosts, 'pi')).toEqual([])
  })
})

describe('parsePort', () => {
  it('leaves an empty port to ssh and refuses what is not one', () => {
    expect(parsePort(' ')).toBeNull()
    expect(parsePort('2222')).toBe(2222)
    for (const text of ['0', '65536', '22a', '-1', '1e3']) expect(parsePort(text)).toBeUndefined()
  })
})
