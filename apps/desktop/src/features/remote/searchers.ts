import { MAX_SEARCH_CLIENT_CHARS } from '@mood-code/protocol'
import { failure } from './lookup'

// A desktop passes on the searches of its phones, and here they all come from that one device.
export type Searcher = { deviceId: string; client: string | null }

export const searcherOf = ({ client }: { client?: string }, deviceId: string): Searcher | null =>
  client !== undefined && (client === '' || client.length > MAX_SEARCH_CLIENT_CHARS)
    ? null
    : { deviceId, client: client ?? null }

export const badClient = () => failure('badRequest', 'That search names no usable client.')

export const clientOf = ({ deviceId, client }: Searcher) => client ?? deviceId

export const searchersOf = <T>() => {
  const byDevice = new Map<string, Map<string | null, T>>()
  return {
    get: ({ deviceId, client }: Searcher) => byDevice.get(deviceId)?.get(client),
    set: ({ deviceId, client }: Searcher, value: T) => {
      byDevice.set(deviceId, (byDevice.get(deviceId) ?? new Map<string | null, T>()).set(client, value))
    },
    delete: ({ deviceId, client }: Searcher) => {
      const own = byDevice.get(deviceId)
      own?.delete(client)
      if (own?.size === 0) byDevice.delete(deviceId)
    },
    of: (deviceId: string): Array<Searcher> =>
      [...(byDevice.get(deviceId)?.keys() ?? [])].map((client) => ({ deviceId, client }))
  }
}
