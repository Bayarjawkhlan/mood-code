import { PROTOCOL_VERSION } from '../index.ts'
import type { Command, CommandType, Envelope, Event, EventOf, EventType, ProtocolError, ResultFor } from '../index.ts'
import { openSecureChannel } from './connection.ts'
import type { HandshakeOptions, SecureChannel, WebSocketLike } from './connection.ts'
import { checkedRandomBytes, systemRandomBytes } from './crypto.ts'
import type { RandomBytes } from './crypto.ts'
import { ConnectionClosedError, RequestError } from './errors.ts'

export type ClientOptions = { requestTimeoutMs?: number; randomBytes?: RandomBytes }

const REQUEST_TIMEOUT_MS = 15_000
// Longer than the desktop's own 60 s for these, so its answer arrives first.
const SLOW_REQUEST_TIMEOUT_MS = 65_000
const SLOW_COMMANDS: ReadonlySet<CommandType> = new Set([
  'setThreadChoice',
  'forkThread',
  'rewindThread',
  'getChanges',
  'getChangePatch',
  'getJob',
  'getJobChanges',
  'getJobChangePatch',
  'previewJob',
  'actOnJob',
  'previewJobsMerge',
  'mergeJobs',
  'undoJobsMerge',
  'getIssueSources',
  'listIssues',
  'listIssueLabels',
  'getIssue',
  'addJobsFromIssues',
  'getAutomation',
  'newAutomationDraft',
  'reviewAutomation',
  'createAutomation',
  'saveAutomation',
  'testAutomation',
  'answerAutomationProposal',
  'listFolders',
  'addProject',
  'listWorktrees',
  'previewWorktreeRemoval',
  'removeWorktree',
  'previewWorktreeMerge',
  'mergeIntoParent',
  'bringBackWorktree',
  'searchThreads',
  'searchInFiles',
  'searchSessions',
  'getSession',
  'importSession',
  'setServerSetting',
  'listAccountModels',
  'setAccountModel',
  'listSimulators',
  'shutDownSimulator',
  'watchSimulator'
])
// These run the project's hooks, and the desktop gives itself 7 minutes.
const HOOKED_REQUEST_TIMEOUT_MS = 7 * 60_000 + 5_000
const HOOKED_COMMANDS: ReadonlySet<CommandType> = new Set([
  'gitGenerateMessage',
  'gitCommit',
  'gitPush',
  'mergeWorktree',
  // A first boot moves the simulator's data over, and the desktop gives it 6 minutes.
  'openSimulator'
])
// Longer than the 10 minutes the desktop gives an input, whose first one may have to build the tool that taps.
const SIMULATOR_INPUT_TIMEOUT_MS = 10 * 60_000 + 5_000

export const usualTimeout = (type: CommandType) => {
  if (type === 'sendSimulatorInput') return SIMULATOR_INPUT_TIMEOUT_MS
  if (HOOKED_COMMANDS.has(type)) return HOOKED_REQUEST_TIMEOUT_MS
  return SLOW_COMMANDS.has(type) ? SLOW_REQUEST_TIMEOUT_MS : REQUEST_TIMEOUT_MS
}

export type RequestOptions = { timeoutMs?: number }

export type ProtocolClient = {
  readonly deviceId: string
  request: <C extends Command>(command: C, options?: RequestOptions) => Promise<ResultFor<C['type']>>
  on: <T extends EventType>(type: T, listener: (event: EventOf<T>) => void) => () => void
  onEvent: (listener: (event: Event) => void) => () => void
  // The code and reason are plaintext and advisory; forget a desktop only on the encrypted deviceRevoked event.
  onClose: (listener: (code: number, reason: string) => void) => () => void
  close: (code?: number, reason?: string) => void
}

type Pending = {
  type: Command['type']
  resolve: (result: ResultFor<Command['type']>) => void
  reject: (error: Error) => void
  timer: ReturnType<typeof setTimeout>
}

export function requestId(randomBytes: RandomBytes): string {
  const bytes = checkedRandomBytes(randomBytes, 16)
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x40
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

function localError(code: ProtocolError['code'], message: string, retryable: boolean): RequestError {
  return new RequestError({ code, message, retryable })
}

export function createClient(channel: SecureChannel, options: ClientOptions = {}): ProtocolClient {
  const randomBytes = options.randomBytes ?? systemRandomBytes
  const timeoutOf = (type: CommandType) => options.requestTimeoutMs ?? usualTimeout(type)
  const pending = new Map<string, Pending>()
  const eventListeners = new Set<(event: Event) => void>()
  const closeListeners = new Set<(code: number, reason: string) => void>()
  let closed: ConnectionClosedError | null = null

  const settle = (id: string) => {
    const entry = pending.get(id)
    if (!entry) return null
    pending.delete(id)
    clearTimeout(entry.timer)
    return entry
  }

  const receive = (envelope: Envelope) => {
    switch (envelope.kind) {
      case 'reply': {
        const entry = settle(envelope.id)
        if (!entry) return
        const { outcome } = envelope
        if (outcome.status === 'error') entry.reject(new RequestError(outcome.error))
        else if (outcome.result.type !== entry.type)
          entry.reject(localError('internal', `reply to ${entry.type} carried ${outcome.result.type}`, false))
        else entry.resolve(outcome.result)
        return
      }
      case 'event':
        for (const listener of eventListeners) listener(envelope.event)
        return
      case 'request':
        return
    }
  }

  channel.listen({
    envelope: receive,
    closed(code, reason) {
      closed = new ConnectionClosedError(code, reason)
      for (const id of [...pending.keys()]) settle(id)?.reject(closed)
      for (const listener of closeListeners) listener(code, reason)
    }
  })

  const subscribe = <T>(set: Set<T>, listener: T) => {
    set.add(listener)
    return () => {
      set.delete(listener)
    }
  }

  return {
    deviceId: channel.deviceId,
    request(command, requestOptions) {
      if (closed) return Promise.reject(closed)
      const id = requestId(randomBytes)
      return new Promise((resolve, reject) => {
        const timeoutMs = requestOptions?.timeoutMs ?? timeoutOf(command.type)
        const timer = setTimeout(() => {
          settle(id)?.reject(localError('timeout', `${command.type} got no reply in ${timeoutMs} ms`, true))
        }, timeoutMs)
        pending.set(id, {
          type: command.type,
          resolve: resolve as Pending['resolve'],
          reject,
          timer
        })
        try {
          channel.send({ protocolVersion: PROTOCOL_VERSION, kind: 'request', id, command })
        } catch (error) {
          settle(id)
          reject(error instanceof Error ? error : new Error(String(error)))
        }
      })
    },
    on(type, listener) {
      return subscribe(eventListeners, (event: Event) => {
        if (event.type === type) listener(event as EventOf<typeof type>)
      })
    },
    onEvent: (listener) => subscribe(eventListeners, listener),
    onClose: (listener) => subscribe(closeListeners, listener),
    close(code, reason) {
      channel.close(code, reason)
    }
  }
}

export type ConnectOptions = HandshakeOptions &
  ClientOptions & {
    appVersion: string
    platform: string
  }

export async function connect(
  socket: WebSocketLike,
  options: ConnectOptions
): Promise<{ client: ProtocolClient; hello: ResultFor<'hello'> }> {
  const channel = await openSecureChannel(socket, options)
  const client = createClient(channel, options)
  try {
    const hello = await client.request({
      type: 'hello',
      deviceId: channel.deviceId,
      protocolVersion: options.protocolVersion ?? PROTOCOL_VERSION,
      appVersion: options.appVersion,
      platform: options.platform
    })
    return { client, hello }
  } catch (error) {
    client.close()
    throw error
  }
}
