// A command-line phone for checking the desktop server without a device. Run: node bin/mood-remote.ts help
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { hostname } from 'node:os'
import {
  ConnectionClosedError,
  HandshakeError,
  PAIR_LINK_PREFIX,
  RequestError,
  connect,
  decodePairLink,
  fromBase64Url,
  generateKeyPair,
  keyPairFromSecret,
  toBase64Url
} from '../ts/client/index.ts'
import type { DeviceMode, ProtocolClient, WebSocketLike } from '../ts/client/index.ts'
import { CLOSE_CODES } from '../ts/index.ts'
import type { ApprovalDecision, Command, Event, ResultFor } from '../ts/index.ts'

type Stored = {
  machineName: string
  addresses: Array<string>
  port: number
  desktopKey: string
  deviceId: string
  secretKey: string
}

type Flags = Record<string, string | true>

const USAGE = `mood-remote <command> [args] [--key file] [--address host] [--port n]

  pair <link> [--name text]          pair with a moodcode://pair#… link and save the key file
  hello [--tamper | --replay]        connect and print the hello result
  projects                           list projects
  threads [--project id]             list threads
  thread <threadId>                  one thread with its approvals and sub-threads
  transcript <threadId> [--sub id] [--before itemId] [--limit n]
  send <threadId> <text>             send a prompt (sent or queued)
  start <projectId> <text>           start a thread with the project's defaults
  interrupt <threadId>               stop the running turn
  approve <threadId> [requestId] [--decision once|thread|deny]
  answer <threadId> <answer>...      answer the thread's pending questions, one answer per question
  snooze-options                     the desktop's snooze menu
  snooze <threadId> <until ms | option id | clear>
  settle <threadId> [--undo]
  unread <threadId> [--undo]         mark a thread unread, or read with --undo
  inbox                              the desktop's Inbox groups and count
  schedules                          list schedules
  history <scheduleId>               a schedule's runs, newest first
  run-schedule <scheduleId>          run a schedule now
  pause <scheduleId> [--undo]        pause a schedule, or resume it with --undo
  watch <threadId> [--seconds n]     print events for a thread
  terminal <projectId> [--run text] [--seconds n] [--list] [--attach id]
  ls <projectId> [path]              list a folder in a project
  cat <projectId> <path>             print a text file from a project

The key file defaults to ./mood-remote-key.json.`

const parseArgs = (argv: Array<string>) => {
  const positional: Array<string> = []
  const flags: Flags = {}
  for (let index = 0; index < argv.length; index++) {
    const arg = argv[index] ?? ''
    if (!arg.startsWith('--')) {
      positional.push(arg)
      continue
    }
    const next = argv[index + 1]
    const name = arg.slice(2)
    if (next !== undefined && !next.startsWith('--') && !['tamper', 'replay', 'undo', 'list'].includes(name)) {
      flags[name] = next
      index++
    } else {
      flags[name] = true
    }
  }
  return { positional, flags }
}

const text = (flags: Flags, name: string) => {
  const value = flags[name]
  return typeof value === 'string' ? value : undefined
}

const fail = (message: string): never => {
  console.error(message)
  process.exit(1)
}

const fingerprint = (publicKey: Uint8Array) => {
  const digest = createHash('sha256').update(publicKey).digest()
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'
  let bits = 0
  let buffer = 0
  let out = ''
  for (const byte of digest) {
    buffer = (buffer << 8) | byte
    bits += 8
    while (bits >= 5 && out.length < 8) {
      bits -= 5
      out += alphabet[(buffer >> bits) & 31]
    }
    if (out.length === 8) break
  }
  return out
}

type Tap = { first: Uint8Array | null; replay: () => void }

// Wraps the socket to corrupt or resend the first encrypted frame, for the 4400 checks.
const tapped = (socket: WebSocket, mode: 'tamper' | 'replay' | null): { socket: WebSocketLike; tap: Tap } => {
  const tap: Tap = { first: null, replay: () => tap.first && socket.send(tap.first) }
  const wrapper: WebSocketLike = {
    get readyState() {
      return socket.readyState
    },
    get binaryType() {
      return socket.binaryType
    },
    set binaryType(value) {
      socket.binaryType = value
    },
    send(data) {
      if (typeof data !== 'string' && tap.first === null) {
        tap.first = data.slice()
        if (mode === 'tamper') {
          const bad = data.slice()
          bad[3] = (bad[3] ?? 0) ^ 1
          socket.send(bad)
          return
        }
      }
      socket.send(data)
    },
    close: (code, reason) => socket.close(code, reason),
    addEventListener: (type, listener) => socket.addEventListener(type, listener),
    removeEventListener: (type, listener) => socket.removeEventListener(type, listener)
  }
  return { socket: wrapper, tap }
}

const openSocket = (host: string, port: number, timeoutMs: number) =>
  new Promise<WebSocket>((resolve, reject) => {
    const url = host.includes(':') && !host.startsWith('[') ? `ws://[${host}]:${port}/` : `ws://${host}:${port}/`
    const socket = new WebSocket(url)
    socket.binaryType = 'arraybuffer'
    const timer = setTimeout(() => {
      socket.close()
      reject(new Error(`${url} did not answer`))
    }, timeoutMs)
    socket.addEventListener('open', () => {
      clearTimeout(timer)
      resolve(socket)
    })
    socket.addEventListener('error', () => {
      clearTimeout(timer)
      reject(new Error(`${url} refused the connection`))
    })
  })

const firstSocket = async (hosts: Array<string>, port: number) => {
  const errors: Array<string> = []
  for (const host of hosts) {
    try {
      return await openSocket(host, port, 3000)
    } catch (error) {
      errors.push(String(error))
    }
  }
  return fail(`Could not reach the computer:\n  ${errors.join('\n  ')}`)
}

const describeFailure = (error: unknown) => {
  if (error instanceof HandshakeError) {
    return error.refusal
      ? `Refused (${error.refusal.code}): ${error.refusal.message}`
      : `Handshake failed (${error.failure}): ${error.message}`
  }
  if (error instanceof ConnectionClosedError)
    return `Connection closed with ${error.code}${error.reason ? `: ${error.reason}` : ''}`
  if (error instanceof RequestError) return `Error ${error.code}: ${error.message}`
  return String(error)
}

const keyFile = (flags: Flags) => text(flags, 'key') ?? 'mood-remote-key.json'

const loadStored = (flags: Flags): Stored => {
  try {
    return JSON.parse(readFileSync(keyFile(flags), 'utf8')) as Stored
  } catch {
    return fail(`No key file at ${keyFile(flags)}; run pair first`)
  }
}

const hostsFor = (flags: Flags, addresses: Array<string>) => {
  const address = text(flags, 'address')
  return address ? [address] : addresses
}

const portFor = (flags: Flags, port: number) => Number(text(flags, 'port') ?? port)

const appInfo = { appVersion: 'mood-remote', platform: 'node' }

const pair = async (link: string, flags: Flags) => {
  const data = decodePairLink(link) ?? fail(`Expected a ${PAIR_LINK_PREFIX}… link with pairing data`)
  const deviceKey = generateKeyPair()
  console.log(`Device fingerprint: ${fingerprint(deviceKey.publicKey)} (the computer shows the same)`)
  if (data.x < Date.now()) console.log('Note: this link has expired; the computer should refuse it.')
  const socket = await firstSocket(hostsFor(flags, data.a), portFor(flags, data.p))
  const mode: DeviceMode = {
    kind: 'pair',
    tokenId: fromBase64Url(data.t),
    pairSecret: fromBase64Url(data.s),
    deviceName: text(flags, 'name') ?? `mood-remote on ${hostname()}`,
    platform: 'node'
  }
  const { client, hello } = await connect(socket, {
    ...appInfo,
    desktopPublicKey: fromBase64Url(data.k),
    deviceKey: { publicKey: deviceKey.publicKey.slice(), secretKey: deviceKey.secretKey.slice() },
    mode,
    handshakeTimeoutMs: 75_000
  })
  const stored: Stored = {
    machineName: data.n,
    addresses: data.a,
    port: data.p,
    desktopKey: data.k,
    deviceId: client.deviceId,
    secretKey: toBase64Url(deviceKey.secretKey)
  }
  writeFileSync(keyFile(flags), JSON.stringify(stored, null, 2), { mode: 0o600 })
  console.log(`Paired with ${hello.machineName} as ${client.deviceId}; key saved to ${keyFile(flags)}`)
  client.close()
}

const open = async (flags: Flags, mode: 'tamper' | 'replay' | null = null) => {
  const stored = loadStored(flags)
  const raw = await firstSocket(hostsFor(flags, stored.addresses), portFor(flags, stored.port))
  const { socket, tap } = tapped(raw, mode)
  const closed = new Promise<{ code: number; reason: string }>((resolve) =>
    raw.addEventListener('close', (event) => resolve({ code: event.code, reason: event.reason }))
  )
  const secret = fromBase64Url(stored.secretKey)
  const protocolVersion = text(flags, 'protocol-version')
  const connected = await connect(socket, {
    ...appInfo,
    desktopPublicKey: fromBase64Url(stored.desktopKey),
    deviceKey: keyPairFromSecret(secret),
    mode: { kind: 'connect', deviceId: stored.deviceId },
    ...(protocolVersion ? { protocolVersion: Number(protocolVersion) } : {})
  }).catch(async (error: unknown) => {
    const close = await Promise.race([closed, new Promise<null>((resolve) => setTimeout(() => resolve(null), 3000))])
    console.log(describeFailure(error))
    if (close) console.log(`Closed with ${close.code}`)
    process.exit(2)
  })
  return { ...connected, tap, closed }
}

const run = async <C extends Command>(client: ProtocolClient, command: C): Promise<ResultFor<C['type']>> => {
  try {
    return await client.request(command)
  } catch (error) {
    console.log(describeFailure(error))
    client.close()
    return process.exit(3)
  }
}

const print = (value: unknown) => console.log(JSON.stringify(value, null, 2))

const eventLine = (event: Event) => {
  switch (event.type) {
    case 'chatItemStreaming':
      return `streaming ${event.itemId} +${JSON.stringify(event.append)}`
    case 'chatItemAppended':
    case 'chatItemUpdated':
      return `${event.type} ${event.item.kind} ${event.item.id}${event.subThreadId ? ` (sub ${event.subThreadId})` : ''}`
    case 'threadCreated':
    case 'threadUpdated':
      return `${event.type} ${event.thread.id} ${event.thread.status} "${event.thread.title}"`
    case 'terminalOutput':
      return null
    default:
      return JSON.stringify(event)
  }
}

const decisions: Array<ApprovalDecision> = ['once', 'thread', 'deny']

const main = async () => {
  const { positional, flags } = parseArgs(process.argv.slice(2))
  const [command, ...args] = positional
  if (!command || command === 'help') return console.log(USAGE)
  if (command === 'pair') return pair(args[0] ?? fail('pair needs a link'), flags)

  const mode = flags.tamper ? 'tamper' : flags.replay ? 'replay' : null
  const { client, hello, tap, closed } = await open(flags, mode)
  const done = () => {
    client.close()
    process.exit(0)
  }
  switch (command) {
    case 'hello': {
      print(hello)
      if (mode !== 'replay') return done()
      tap.replay()
      console.log('Sent the hello frame again')
      const close = await closed
      console.log(`Closed with ${close.code}`)
      return process.exit(close.code === CLOSE_CODES.badFrame ? 0 : 4)
    }
    case 'projects':
      print((await run(client, { type: 'listProjects' })).projects)
      return done()
    case 'threads': {
      const project = text(flags, 'project')
      const { threads } = await run(client, { type: 'listThreads', ...(project ? { projectId: project } : {}) })
      for (const thread of threads) {
        console.log(`${thread.id}  ${thread.status.padEnd(15)} ${thread.agent.padEnd(7)} ${thread.title}`)
      }
      return done()
    }
    case 'thread':
      print(await run(client, { type: 'getThread', threadId: args[0] ?? fail('thread needs an id') }))
      return done()
    case 'transcript': {
      const sub = text(flags, 'sub')
      const before = text(flags, 'before')
      const limit = text(flags, 'limit')
      print(
        await run(client, {
          type: 'getTranscript',
          threadId: args[0] ?? fail('transcript needs a thread id'),
          ...(sub ? { subThreadId: sub } : {}),
          ...(before ? { before } : {}),
          ...(limit ? { limit: Number(limit) } : {})
        })
      )
      return done()
    }
    case 'send':
      print(
        await run(client, {
          type: 'sendPrompt',
          threadId: args[0] ?? fail('send needs a thread id'),
          text: args.slice(1).join(' ')
        })
      )
      return done()
    case 'start':
      print(
        await run(client, {
          type: 'startThread',
          projectId: args[0] ?? fail('start needs a project id'),
          text: args.slice(1).join(' ')
        })
      )
      return done()
    case 'interrupt':
      print(await run(client, { type: 'interrupt', threadId: args[0] ?? fail('interrupt needs a thread id') }))
      return done()
    case 'approve': {
      const threadId = args[0] ?? fail('approve needs a thread id')
      const decision = (text(flags, 'decision') ?? 'once') as ApprovalDecision
      if (!decisions.includes(decision)) fail(`decision is one of ${decisions.join(', ')}`)
      let requestId = args[1]
      if (!requestId) {
        const { approvals } = await run(client, { type: 'getThread', threadId })
        requestId = approvals[0]?.requestId ?? fail('That thread has no pending approval')
        console.log(`Answering ${approvals[0]?.tool}: ${approvals[0]?.detail}`)
      }
      print(await run(client, { type: 'answerApproval', threadId, requestId, decision }))
      return done()
    }
    case 'answer': {
      const [threadId = fail('answer needs a thread id'), ...answers] = args
      const { questions = [] } = await run(client, { type: 'getThread', threadId })
      const pending = questions[0] ?? fail('That thread has no pending question')
      for (const prompt of pending.questions) {
        console.log(`${prompt.header || prompt.question}: ${prompt.options.map((option) => option.label).join(' | ')}`)
      }
      print(await run(client, { type: 'answerQuestion', threadId, requestId: pending.requestId, answers }))
      return done()
    }
    case 'snooze-options':
      print((await run(client, { type: 'getSnoozeOptions' })).options)
      return done()
    case 'snooze': {
      const threadId = args[0] ?? fail('snooze needs a thread id')
      const target = args[1] ?? fail('snooze needs a time, an option id or clear')
      let until: number | null = null
      if (target !== 'clear') {
        until = Number(target)
        if (!Number.isFinite(until)) {
          const { options } = await run(client, { type: 'getSnoozeOptions' })
          until = options.find((option) => option.id === target)?.until ?? fail(`No snooze option ${target}`)
        }
      }
      print(await run(client, { type: 'snooze', threadId, until }))
      return done()
    }
    case 'settle':
      print(
        await run(client, {
          type: 'settle',
          threadId: args[0] ?? fail('settle needs a thread id'),
          settled: !flags.undo
        })
      )
      return done()
    case 'unread':
      print(
        await run(client, {
          type: 'markUnread',
          threadId: args[0] ?? fail('unread needs a thread id'),
          unread: !flags.undo
        })
      )
      return done()
    case 'inbox':
      print((await run(client, { type: 'getInbox' })).inbox)
      return done()
    case 'schedules':
      print((await run(client, { type: 'listSchedules' })).schedules)
      return done()
    case 'history':
      print(
        await run(client, { type: 'getScheduleHistory', scheduleId: args[0] ?? fail('history needs a schedule id') })
      )
      return done()
    case 'run-schedule':
      print(await run(client, { type: 'runSchedule', scheduleId: args[0] ?? fail('run-schedule needs a schedule id') }))
      return done()
    case 'pause':
      print(
        await run(client, {
          type: 'setScheduleEnabled',
          scheduleId: args[0] ?? fail('pause needs a schedule id'),
          enabled: Boolean(flags.undo)
        })
      )
      return done()
    case 'watch': {
      const threadId = args[0] ?? fail('watch needs a thread id')
      const seconds = Number(text(flags, 'seconds') ?? 30)
      const started = Date.now()
      const perSecond = new Map<number, number>()
      client.onEvent((event) => {
        const line = eventLine(event)
        if (event.type === 'chatItemStreaming') {
          const second = Math.floor((Date.now() - started) / 1000)
          perSecond.set(second, (perSecond.get(second) ?? 0) + 1)
        }
        if (line) console.log(`${((Date.now() - started) / 1000).toFixed(2).padStart(6)}s ${line}`)
      })
      client.onClose((code) => {
        console.log(`Closed with ${code}`)
        process.exit(0)
      })
      await run(client, { type: 'watchThread', threadId })
      console.log(`Watching ${threadId} for ${seconds} s`)
      await new Promise((resolve) => setTimeout(resolve, seconds * 1000))
      if (perSecond.size > 0) {
        console.log(`Most streaming frames in one second: ${Math.max(...perSecond.values())}`)
      }
      return done()
    }
    case 'terminal': {
      const projectId = args[0] ?? fail('terminal needs a project id')
      if (flags.list) {
        print((await run(client, { type: 'terminalList', projectId })).terminals)
        return done()
      }
      const attach = text(flags, 'attach')
      const terminalId =
        attach ?? (await run(client, { type: 'terminalOpen', projectId, cols: 100, rows: 30 })).terminalId
      console.log(`Terminal ${terminalId}`)
      client.onEvent((event) => {
        if (event.type === 'terminalOutput' && event.terminalId === terminalId) process.stdout.write(event.data)
        if (event.type === 'terminalExited' && event.terminalId === terminalId) console.log(`\n[exited ${event.code}]`)
      })
      if (attach) await run(client, { type: 'terminalResize', terminalId, cols: 100, rows: 30 })
      const input = text(flags, 'run')
      if (input) await run(client, { type: 'terminalInput', terminalId, data: `${input}\r` })
      await new Promise((resolve) => setTimeout(resolve, Number(text(flags, 'seconds') ?? 3) * 1000))
      if (!attach) await run(client, { type: 'terminalClose', terminalId })
      return done()
    }
    case 'ls': {
      const result = await run(client, {
        type: 'fileList',
        projectId: args[0] ?? fail('ls needs a project id'),
        path: args[1] ?? ''
      })
      for (const entry of result.entries) {
        console.log(`${entry.kind.padEnd(9)} ${String(entry.size ?? '').padStart(9)}  ${entry.name}`)
      }
      return done()
    }
    case 'cat': {
      const result = await run(client, {
        type: 'fileRead',
        projectId: args[0] ?? fail('cat needs a project id'),
        path: args[1] ?? fail('cat needs a path')
      })
      if (result.binary) console.log(`[binary file, ${result.size} bytes]`)
      else
        process.stdout.write(`${result.text ?? ''}${result.truncated ? `\n[truncated at ${result.size} bytes]\n` : ''}`)
      return done()
    }
    default:
      console.log(USAGE)
      return done()
  }
}

main().catch((error: unknown) => fail(describeFailure(error)))
