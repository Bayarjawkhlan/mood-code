import type { SshHost } from '@/lib/ipc'

const MAX_SUGGESTIONS = 6

// Aliases first, then host names; an exact alias is already chosen, so it is not suggested again.
export const matchSshHosts = (hosts: ReadonlyArray<SshHost>, query: string) => {
  const needle = query.trim().toLowerCase()
  if (hosts.some((host) => host.alias.toLowerCase() === needle)) return []
  const byAlias = hosts.filter((host) => host.alias.toLowerCase().includes(needle))
  const byName = hosts.filter(
    (host) => !byAlias.includes(host) && needle !== '' && host.hostName?.toLowerCase().includes(needle) === true
  )
  return [...byAlias, ...byName].slice(0, MAX_SUGGESTIONS)
}

// Empty is ssh's own default (its config, else 22); undefined is not a port.
export const parsePort = (text: string): number | null | undefined => {
  const trimmed = text.trim()
  if (trimmed === '') return null
  if (!/^\d{1,5}$/.test(trimmed)) return undefined
  const port = Number(trimmed)
  return port >= 1 && port <= 65535 ? port : undefined
}
