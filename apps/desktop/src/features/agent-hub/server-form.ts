import type { McpServer, McpTransport } from '@/lib/ipc'

export type ServerDraft = {
  name: string
  transport: McpTransport
  command: string
  args: string
  url: string
  env: string
  headers: string
}

export const EMPTY_SERVER: ServerDraft = {
  name: '',
  transport: 'stdio',
  command: '',
  args: '',
  url: '',
  env: '',
  headers: ''
}

// One `KEY=value` (or `Header: value`) per line; blank lines and lines without a separator are skipped.
export const parsePairs = (text: string, separator: '=' | ':') =>
  Object.fromEntries(
    text
      .split('\n')
      .map((line) => {
        const at = line.indexOf(separator)
        return at <= 0 ? null : ([line.slice(0, at).trim(), line.slice(at + 1).trim()] as const)
      })
      .filter((pair): pair is readonly [string, string] => pair !== null && pair[0] !== '')
  )

// Quotes group words, so `--root "My Folder"` is two arguments.
export const splitArgs = (text: string) =>
  [...text.matchAll(/"([^"]*)"|'([^']*)'|(\S+)/g)].map((match) => match[1] ?? match[2] ?? match[3] ?? '')

export const toServer = (draft: ServerDraft): McpServer => {
  const isHttp = draft.transport === 'http'
  return {
    name: draft.name.trim(),
    transport: draft.transport,
    command: isHttp ? null : draft.command.trim(),
    args: isHttp ? [] : splitArgs(draft.args),
    url: isHttp ? draft.url.trim() : null,
    env: isHttp ? {} : parsePairs(draft.env, '='),
    headers: isHttp ? parsePairs(draft.headers, ':') : {}
  }
}

export const isServerReady = (draft: ServerDraft) =>
  /^[\w-]+$/.test(draft.name.trim()) &&
  (draft.transport === 'http' ? /^https?:\/\/\S+$/.test(draft.url.trim()) : draft.command.trim() !== '')

export const targetOf = (server: McpServer) =>
  server.transport === 'http' ? (server.url ?? '') : [server.command ?? '', ...server.args].join(' ').trim()
