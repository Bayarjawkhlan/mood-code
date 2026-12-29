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
import type {
  AccessLevel,
  AccountModelChange,
  ApprovalDecision,
  AutomationDraft,
  ChangeScope,
  Command,
  ComposerTarget,
  Event,
  IssueSource,
  IssueStatusFilter,
  JobAct,
  JobCard,
  JobEdit,
  JobInput,
  JobLookAction,
  JobWhen,
  ProjectChange,
  PushEvent,
  ResultFor,
  ReviewNoteInput,
  SessionSource,
  SettingChange,
  SimulatorInput,
  WorktreeRef
} from '../ts/index.ts'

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
  commands <threadId>                the "/" menu of a thread; --project id [--provider id] for a new thread
  command <threadId> <name>          the text a menu entry puts in the message
  find <threadId> [query] [--limit n]  files and folders for "@"; --project id instead of the thread id
  suggest <threadId>                 suggested prompts; a late guess is printed for --seconds n
  queue <threadId>                   queued prompts
  queue-edit <threadId> <queuedId> <text>
  queue-remove <threadId> <queuedId>
  queue-move <threadId> <queuedId> [beforeId]  before another prompt, or to the end
  queue-now <threadId> <queuedId>    stop the turn and send this one next
  choice <threadId>                  model, effort and access level, and what the thread can use
  choose <threadId> [--provider id --model id|default --effort level] [--access level]
  changes <threadId> [turn | thread | uncommitted]  changed files, for the whole thread by default
  patch <threadId> <turn | thread | uncommitted> <path>
  notes <threadId> <file.json>       send review notes, a JSON array of ReviewNoteInput
  rename <threadId> <title>
  pin <threadId> [--undo]
  fork <threadId> [itemId]           a copy of the thread, or up to the end of a prompt's turn
  rewind <threadId> <itemId> [--files]  back to before a prompt, with the files too
  bots                               the bots in the rail's order
  bot-threads                        every bot's chats and looks
  bot <botId>                        a bot's home: requests, suggestions, board, channels and triggers
  bot-picture <botId>
  bot-chat <botId> [--new]           the thread id of its home chat, or of a new chat
  bot-pause <botId> [--undo]
  bot-mute <botId> [--undo]
  bot-unread <botId> [--undo]        mark a bot unread, or all its threads read with --undo
  bot-suggestion <botId> <suggestionId> <start | dismiss>
  bot-look <botId>                   look around now
  bot-trigger <botId> <triggerId> <on | off | decline>
  bot-trigger <botId> <triggerId> approve <fingerprint>   the fingerprint that bot shows beside the trigger
  bot-done <botId> <itemId> [--undo]   close a board item, or open it again
  bot-hand <botId> <itemId>          hand a board item to the bot
  bot-watch <botId> [--seconds n]    print its home and the events of the bots
  inbox                              the desktop's Inbox groups and count
  jobs [--finished | --find text]    the job board as lines, or the finished jobs, or a search
  jobs-state                         the factory, counts, projects and what happened while nobody was there
  job <jobId>                        one job with its results
  job-report <jobId>
  job-changes <jobId>                its changed files and commits
  job-patch <jobId> <commit> <path>
  job-options                        recipes and kinds
  job-list <file>                    split a pasted list, without adding anything
  job-add <projectId> <title> [--text t] [--recipe id] [--points "a|b"] [--provider id --model id --effort level]
  job-edit <jobId> <JobEdit as JSON>
  job-copy <jobId>
  job-from <threadId> [--request id] a job from a thread
  job-follow <jobId> <at> <index>... follow-ups of a hand-in as jobs
  job-when <jobId>                   waves and times to offer
  job-queue <jobId> [JobWhen as JSON] [--auto]  the next free place by default
  job-preview <jobId> <start|stop|takeAsIs|finish|throwAway|merge|delete>
  job-act <jobId> <JobAct as JSON>   for example '{"type":"stop","lookId":"…","loses":"nothing"}'
  job-undo <undoId>
                                     --request id on these, job-add, job-copy, job-follow, job-queue and issue-jobs:
                                     sent twice with one id, the second gets the first answer
  jobs-merge <projectId> [--branch b] [--look id]  the question, or the merge once --look answers it
  jobs-merge-cancel <projectId> <branch>
  jobs-merge-undo <projectId> <commit>
  jobs-merge-keep <projectId> <commit>
  factory <on | off> [--total n] [--per-project n]
  jobs-seen                          put away what happened while nobody was there
  jobs-watch [jobId] [--seconds n]   print what changes on the board
  issue-sources                      repositories and Linear teams
  issues <projectId | --team id> [--status open|backlog|closed|all] [--find text] [--after cursor]
  issue-labels <projectId>
  issue <projectId> <number>         or issue --linear id
  issue-jobs <projectId> <number>... jobs from issues; --linear takes the ids of Linear issues, with commas, instead
  schedules                          list schedules
  history <scheduleId>               a schedule's runs, newest first
  run-schedule <scheduleId>          run a schedule now
  pause <scheduleId> [--undo]        pause a schedule, or resume it with --undo
  pause-all [--undo]                 hold every schedule back
  automation <scheduleId>            the whole automation, with its draft and version
  automation-templates
  automation-new [--project id] [--template id]  a draft to edit
  automation-review <draft json> [--schedule id]
  automation-make <draft json> [--template id] [--paused] [--request id]
  automation-save <scheduleId> <version> <draft json>
  automation-test <draft json> [--schedule id] [--template id] [--trigger id] [--request id]
  automation-copy <scheduleId> [--request id]
  automation-delete <scheduleId>
  automation-suggests <scheduleId> [--undo]
  automation-improve <scheduleId> <fingerprint> <apply | dismiss>
  proposal <threadId> <proposalId> [approve | decline] [--read fingerprint]
  bot-triggers                       the triggers of every bot
  project <projectId>                one project with its defaults
  project-picture <projectId>
  project-set <projectId> <change json>  such as '{"type":"pinned","pinned":true}'
  project-remove <projectId> [--look id]  the question, or the removal once --look answers it
  folders [path] [--environment id]  folders in the home folder
  project-add <path> [--environment id]
  worktrees [projectId] [--size]
  worktree-remove <threadId | --project id --worktree id> [--look id]
  worktree-merge <threadId> [--look id] [--squash] [--remove] [--delete-branch] [--request id]
  worktree-parent <threadId>         move a sub-thread's files into the folder of the thread above it
  worktree-keep <threadId | --project id --worktree id> [--undo]
  worktree-back <threadId>
  search <text> [--after cursor] [--limit n] [--environment id]
  grep <projectId> <text> [--regex] [--case] [--word] [--include globs] [--exclude globs]
  sessions [text] [--source s] [--offset n] [--limit n]
  session <source> <id> [--before n]
  session-import <source> <id> <projectId | none | folder> [--resume]
  simulators                         the computer's simulators and emulators, and what is missing
  sim-open <deviceId>                boot one and wait until it is there
  sim-close <deviceId>               shut one down
  sim-watch <deviceId> [input json]... [--side n] [--seconds n] [--save file.jpg]
                                     watch it, send each SimulatorInput after the first picture, and measure
  settings                           the desktop's settings a phone may change
  setting <change json>              such as '{"setting":"number","key":"autoSettleDays","value":3}'
  models <providerId>                an account's models
  model <providerId> <modelId> <change json>  such as '{"type":"favorite","favorite":true}'
  push                               whether this device gets notifications, and for what
  push-on <expoPushToken> <events>   finished,needsInput,failed,usageLimit
  push-off
  push-open <id>                     what a notification is about
  request <json | @file>...          any commands, in order on one connection; --seconds n prints events after them
  watch <threadId> [--seconds n]     print events for a thread
  terminal <projectId> [--run text] [--seconds n] [--list] [--attach id]
  ls <projectId> [path]              list a folder in a project
  cat <projectId> <path>             print a text file from a project
  get <projectId> <path> <target>    copy any file from a project in pieces

The key file defaults to ./mood-remote-key.json.`

const SWITCHES = new Set([
  'tamper',
  'replay',
  'undo',
  'list',
  'files',
  'new',
  'finished',
  'auto',
  'paused',
  'size',
  'squash',
  'remove',
  'delete-branch',
  'regex',
  'case',
  'word',
  'resume'
])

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
    if (next !== undefined && !next.startsWith('--') && !SWITCHES.has(name)) {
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
    case 'botsChanged':
      return `botsChanged ${event.bots.map((bot) => `${bot.name}: ${bot.ring}, needs you ${bot.needsYou}, "${bot.activity}"`).join('; ')}`
    case 'jobsChanged':
      return [
        `jobsChanged ${event.cards.length} cards, removed [${event.removed.join(', ')}]${event.state ? ', with state' : ''}`,
        ...event.cards.map(jobLine)
      ].join('\n        ')
    case 'simulatorPicture':
      return `simulatorPicture ${event.width}x${event.height}, ${Math.round((event.picture.length * 0.75) / 1024)} KB`
    default:
      return JSON.stringify(event)
  }
}

const botAction = (
  command: string,
  botId: string,
  target: string | undefined,
  choice: string | undefined,
  undo: boolean,
  readAs: string | undefined
) => {
  const id = () => target ?? fail(`${command} needs a second id`)
  switch (command) {
    case 'bot-picture':
      return { type: 'getBotPicture', botId } satisfies Command
    case 'bot-pause':
      return { type: 'setBotPaused', botId, paused: !undo } satisfies Command
    case 'bot-mute':
      return { type: 'setBotMuted', botId, muted: !undo } satisfies Command
    case 'bot-unread':
      return { type: 'markBotUnread', botId, unread: !undo } satisfies Command
    case 'bot-look':
      return { type: 'lookAroundNow', botId } satisfies Command
    case 'bot-done':
      return { type: 'setBotItemDone', botId, itemId: id(), done: !undo } satisfies Command
    case 'bot-hand':
      return { type: 'handOverBotItem', botId, itemId: id() } satisfies Command
    case 'bot-suggestion':
      if (choice === 'start') return { type: 'startBotSuggestion', botId, suggestionId: id() } satisfies Command
      if (choice === 'dismiss') return { type: 'dismissBotSuggestion', botId, suggestionId: id() } satisfies Command
      return fail('bot-suggestion ends with start or dismiss')
    case 'bot-trigger':
      if (choice === 'on' || choice === 'off') {
        return { type: 'setBotTriggerEnabled', botId, triggerId: id(), enabled: choice === 'on' } satisfies Command
      }
      if (choice === 'approve' || choice === 'decline') {
        return {
          type: 'answerBotTrigger',
          botId,
          triggerId: id(),
          approve: choice === 'approve',
          ...(readAs !== undefined && { fingerprint: readAs })
        } satisfies Command
      }
      return fail('bot-trigger ends with on, off, approve or decline')
    default:
      return fail(`No command ${command}`)
  }
}

const macCommand = (command: string, args: Array<string>): Command => {
  const need = (at: number, name: string) => args[at] ?? fail(`${command} needs ${name}`)
  switch (command) {
    case 'simulators':
      return { type: 'listSimulators' }
    case 'sim-open':
      return { type: 'openSimulator', deviceId: need(0, 'a device id') }
    case 'sim-close':
      return { type: 'shutDownSimulator', deviceId: need(0, 'a device id') }
    case 'settings':
      return { type: 'getServerSettings' }
    case 'setting':
      return { type: 'setServerSetting', change: JSON.parse(need(0, 'a change')) as SettingChange }
    case 'models':
      return { type: 'listAccountModels', providerId: need(0, 'an account') }
    case 'model': {
      const change = JSON.parse(need(2, 'a change')) as AccountModelChange
      return { type: 'setAccountModel', providerId: need(0, 'an account'), model: need(1, 'a model'), change }
    }
    case 'push':
      return { type: 'getPush' }
    case 'push-on': {
      const events = need(1, 'events').split(',') as Array<PushEvent>
      return { type: 'registerPush', token: need(0, 'a token'), events }
    }
    case 'push-off':
      return { type: 'unregisterPush' }
    case 'push-open':
      return { type: 'openPush', id: need(0, 'an id') }
    default:
      return fail(`No command ${command}`)
  }
}

const watchSimulator = async (client: ProtocolClient, deviceId: string, inputs: Array<string>, flags: Flags) => {
  const seconds = Number(text(flags, 'seconds') ?? 15)
  const side = text(flags, 'side')
  const save = text(flags, 'save')
  const started = Date.now()
  const since = () => `${((Date.now() - started) / 1000).toFixed(2).padStart(6)}s`
  const sizes: Array<number> = []
  let first: () => void = () => undefined
  const firstPicture = new Promise<void>((resolve) => {
    first = resolve
  })
  client.onEvent((event) => {
    if (!event.type.startsWith('simulator')) return
    console.log(`${since()} ${eventLine(event)}`)
    if (event.type !== 'simulatorPicture') return
    const bytes = Buffer.from(event.picture, 'base64')
    sizes.push(bytes.length)
    if (save) writeFileSync(save, bytes)
    first()
  })
  client.onClose((code) => {
    console.log(`Closed with ${code}`)
    process.exit(0)
  })
  await run(client, { type: 'watchSimulator', deviceId, ...(side && { maxSide: Number(side) }) })
  const end = new Promise((resolve) => setTimeout(resolve, seconds * 1000))
  await Promise.race([firstPicture, end])
  for (const raw of inputs) {
    const input = JSON.parse(raw) as SimulatorInput
    const sent = Date.now()
    const answer = await client
      .request({ type: 'sendSimulatorInput', deviceId, input })
      .then(() => 'ok', describeFailure)
    console.log(`${since()} ${input.type}: ${answer} after ${((Date.now() - sent) / 1000).toFixed(1)} s`)
  }
  await end
  await run(client, { type: 'unwatchSimulator' })
  const total = sizes.reduce((sum, size) => sum + size, 0)
  const passed = (Date.now() - started) / 1000
  console.log(
    `${sizes.length} pictures in ${passed.toFixed(1)} s, ${(sizes.length / passed).toFixed(2)} a second, ${Math.round(total / Math.max(1, sizes.length) / 1024)} KB each`
  )
}

const requestOf = (flags: Flags) => {
  const requestId = text(flags, 'request')
  return requestId ? { requestId } : {}
}

const jobCommand = (command: string, args: Array<string>, flags: Flags): Command => {
  const [id = fail(`${command} needs an id`), second, third] = args
  const need = (value: string | undefined, name: string) => value ?? fail(`${command} needs ${name}`)
  switch (command) {
    case 'job':
      return { type: 'getJob', jobId: id }
    case 'job-report':
      return { type: 'getJobReport', jobId: id }
    case 'job-changes':
      return { type: 'getJobChanges', jobId: id }
    case 'job-patch':
      return { type: 'getJobChangePatch', jobId: id, commit: need(second, 'a commit'), path: need(third, 'a path') }
    case 'job-list':
      return { type: 'readJobList', text: readFileSync(id, 'utf8') }
    case 'job-add': {
      const providerId = text(flags, 'provider')
      const recipe = text(flags, 'recipe')
      const job: JobInput = {
        projectId: id,
        title: need(second, 'a title'),
        ...(flags.text ? { description: text(flags, 'text') ?? '' } : {}),
        ...(recipe ? { recipe } : {}),
        ...(flags.points ? { doneWhen: (text(flags, 'points') ?? '').split('|') } : {}),
        ...(providerId
          ? { choice: { providerId, model: text(flags, 'model') ?? null, effort: text(flags, 'effort') ?? null } }
          : {})
      }
      return { type: 'addJobs', jobs: [job], ...requestOf(flags) }
    }
    case 'job-edit':
      return { type: 'editJob', jobId: id, edit: JSON.parse(need(second, 'an edit')) as JobEdit }
    case 'job-copy':
      return { type: 'copyJob', jobId: id, ...requestOf(flags) }
    case 'job-from':
      return { type: 'addJobFromThread', threadId: id, ...requestOf(flags) }
    case 'job-follow':
      return {
        type: 'addJobFollowUps',
        jobId: id,
        at: Number(need(second, 'the time of the hand-in')),
        picks: args.slice(2).map(Number),
        ...requestOf(flags)
      }
    case 'job-when':
      return { type: 'getJobWhen', jobId: id }
    case 'job-queue': {
      const when = second === undefined ? ({ type: 'room' } satisfies JobWhen) : (JSON.parse(second) as JobWhen)
      return { type: 'queueJob', jobId: id, when, ...(flags.auto ? { runsOnAuto: true } : {}), ...requestOf(flags) }
    }
    case 'job-preview':
      return { type: 'previewJob', jobId: id, action: need(second, 'an action') as JobLookAction }
    case 'job-act':
      return { type: 'actOnJob', jobId: id, act: JSON.parse(need(second, 'an act')) as JobAct, ...requestOf(flags) }
    case 'job-undo':
      return { type: 'undoJobMove', undoId: id, ...requestOf(flags) }
    case 'jobs-merge': {
      const branch = text(flags, 'branch')
      const lookId = text(flags, 'look')
      const what = { projectId: id, ...(branch ? { branch } : {}) }
      return lookId ? { type: 'mergeJobs', ...what, lookId } : { type: 'previewJobsMerge', ...what }
    }
    case 'jobs-merge-cancel':
      return { type: 'cancelJobsMerge', projectId: id, branch: need(second, 'a branch') }
    case 'jobs-merge-undo':
      return { type: 'undoJobsMerge', projectId: id, commit: need(second, 'a commit') }
    case 'jobs-merge-keep':
      return { type: 'keepJobsMerge', projectId: id, commit: need(second, 'a commit') }
    case 'factory': {
      if (id !== 'on' && id !== 'off') return fail('factory needs on or off')
      const total = text(flags, 'total')
      const perProject = text(flags, 'per-project')
      return {
        type: 'setJobFactory',
        paused: id === 'off',
        ...(total ? { total: Number(total) } : {}),
        ...(perProject ? { perProject: Number(perProject) } : {})
      }
    }
    default:
      return fail(`No command ${command}`)
  }
}

const issueCommand = (command: string, args: Array<string>, flags: Flags): Command => {
  const [first] = args
  const projectId = () => first ?? fail(`${command} needs a project id`)
  switch (command) {
    case 'issues': {
      const teamId = text(flags, 'team')
      const search = text(flags, 'find')
      const after = text(flags, 'after')
      const source: IssueSource = teamId ? { type: 'linear', teamId } : { type: 'github', projectId: projectId() }
      const status = (text(flags, 'status') ?? 'open') as IssueStatusFilter
      return {
        type: 'listIssues',
        source,
        filter: { status, ...(search ? { search } : {}) },
        ...(after ? { after } : {})
      }
    }
    case 'issue-labels':
      return { type: 'listIssueLabels', projectId: projectId() }
    case 'issue': {
      const id = text(flags, 'linear')
      return {
        type: 'getIssue',
        issue: id ? { type: 'linear', id } : { type: 'github', projectId: projectId(), number: Number(args[1]) }
      }
    }
    case 'issue-jobs': {
      const linear = text(flags, 'linear')
      const project = projectId()
      return {
        type: 'addJobsFromIssues',
        projectId: project,
        issues: linear
          ? linear.split(',').map((id) => ({ type: 'linear', id }))
          : args.slice(1).map((number) => ({ type: 'github', projectId: project, number: Number(number) })),
        ...requestOf(flags)
      }
    }
    default:
      return fail(`No command ${command}`)
  }
}

const jobLine = ({ id, column, group, title, reason, main, actions }: JobCard) =>
  `${id}  ${column}${group ? `/${group}` : ''}  "${title}"  ${reason?.text ?? ''}  [${main ? `${main.action}*, ` : ''}${actions.join(', ')}]`

const optional = <K extends string>(name: K, value: string | undefined) =>
  (value === undefined ? {} : { [name]: value }) as { [P in K]?: string }

const optionalNumber = <K extends string>(name: K, value: string | undefined) =>
  (value === undefined ? {} : { [name]: Number(value) }) as { [P in K]?: number }

const automationCommand = (command: string, args: Array<string>, flags: Flags): Command => {
  const need = (index: number, name: string) => args[index] ?? fail(`${command} needs ${name}`)
  const draft = (index: number) => JSON.parse(need(index, 'a draft')) as AutomationDraft
  const scheduleId = () => need(0, 'a schedule id')
  const template = optional('templateId', text(flags, 'template'))
  switch (command) {
    case 'pause-all':
      return { type: 'setSchedulesPaused', paused: flags['undo'] !== true }
    case 'automation':
      return { type: 'getAutomation', scheduleId: scheduleId() }
    case 'automation-templates':
      return { type: 'listAutomationTemplates' }
    case 'automation-new':
      return { type: 'newAutomationDraft', ...template, ...optional('projectId', text(flags, 'project')) }
    case 'automation-review':
      return { type: 'reviewAutomation', draft: draft(0), ...optional('scheduleId', text(flags, 'schedule')) }
    case 'automation-make':
      return {
        type: 'createAutomation',
        draft: draft(0),
        ...template,
        paused: flags['paused'] === true,
        ...requestOf(flags)
      }
    case 'automation-save':
      return { type: 'saveAutomation', scheduleId: scheduleId(), version: need(1, 'a version'), draft: draft(2) }
    case 'automation-test':
      return {
        type: 'testAutomation',
        draft: draft(0),
        ...template,
        ...optional('scheduleId', text(flags, 'schedule')),
        ...optional('triggerId', text(flags, 'trigger')),
        ...requestOf(flags)
      }
    case 'automation-copy':
      return { type: 'duplicateAutomation', scheduleId: scheduleId(), ...requestOf(flags) }
    case 'automation-delete':
      return { type: 'deleteAutomation', scheduleId: scheduleId() }
    case 'automation-suggests':
      return { type: 'setAutomationSuggests', scheduleId: scheduleId(), suggests: flags['undo'] !== true }
    case 'automation-improve':
      return {
        type: 'answerAutomationImprovement',
        scheduleId: scheduleId(),
        fingerprint: need(1, 'a fingerprint'),
        apply: need(2, 'apply or dismiss') === 'apply'
      }
    case 'proposal': {
      const ids = { threadId: need(0, 'a thread id'), proposalId: need(1, 'a proposal id') }
      if (args[2] === undefined) return { type: 'getAutomationProposal', ...ids }
      return {
        type: 'answerAutomationProposal',
        ...ids,
        approve: args[2] === 'approve',
        ...optional('fingerprint', text(flags, 'read'))
      }
    }
    case 'bot-triggers':
      return { type: 'listBotTriggers' }
    default:
      return fail(`No command ${command}`)
  }
}

const placeCommand = (command: string, args: Array<string>, flags: Flags): Command => {
  const [first] = args
  const need = (index: number, name: string) => args[index] ?? fail(`${command} needs ${name}`)
  const environment = optional('environmentId', text(flags, 'environment'))
  const lookId = text(flags, 'look')
  const worktree = (): WorktreeRef => {
    const projectId = text(flags, 'project')
    const worktreeId = text(flags, 'worktree')
    return projectId && worktreeId
      ? { type: 'listed', projectId, worktreeId }
      : { type: 'thread', threadId: need(0, 'a thread id') }
  }
  switch (command) {
    case 'project':
      return { type: 'getProject', projectId: need(0, 'a project id') }
    case 'project-picture':
      return { type: 'getProjectPicture', projectId: need(0, 'a project id') }
    case 'project-set':
      return {
        type: 'changeProject',
        projectId: need(0, 'a project id'),
        change: JSON.parse(need(1, 'a change')) as ProjectChange
      }
    case 'project-remove': {
      const projectId = need(0, 'a project id')
      return lookId ? { type: 'removeProject', projectId, lookId } : { type: 'previewProjectRemoval', projectId }
    }
    case 'folders':
      return { type: 'listFolders', path: first ?? '', ...environment }
    case 'project-add':
      return { type: 'addProject', path: need(0, 'a path'), ...environment }
    case 'worktrees':
      return { type: 'listWorktrees', ...optional('projectId', first), withSize: flags['size'] === true }
    case 'worktree-remove':
      return lookId
        ? { type: 'removeWorktree', worktree: worktree(), lookId }
        : { type: 'previewWorktreeRemoval', worktree: worktree() }
    case 'worktree-merge': {
      const threadId = need(0, 'a thread id')
      if (!lookId) return { type: 'previewWorktreeMerge', threadId }
      return {
        type: 'mergeWorktree',
        threadId,
        lookId,
        squash: flags['squash'] === true,
        removeWorktree: flags['remove'] === true,
        deleteBranch: flags['delete-branch'] === true,
        ...requestOf(flags)
      }
    }
    case 'worktree-parent':
      return { type: 'mergeIntoParent', threadId: need(0, 'a thread id') }
    case 'worktree-keep':
      return { type: 'keepWorktree', worktree: worktree(), keep: flags['undo'] !== true }
    case 'worktree-back':
      return { type: 'bringBackWorktree', threadId: need(0, 'a thread id') }
    default:
      return fail(`No command ${command}`)
  }
}

const findCommand = (command: string, args: Array<string>, flags: Flags): Command => {
  const need = (index: number, name: string) => args[index] ?? fail(`${command} needs ${name}`)
  const limit = optionalNumber('limit', text(flags, 'limit'))
  const globs = (name: string) => text(flags, name)?.split(',')
  switch (command) {
    case 'search':
      return {
        type: 'searchThreads',
        query: need(0, 'a text'),
        ...limit,
        ...optional('cursor', text(flags, 'after')),
        ...optional('environmentId', text(flags, 'environment'))
      }
    case 'grep': {
      const include = globs('include')
      const exclude = globs('exclude')
      return {
        type: 'searchInFiles',
        projectId: need(0, 'a project id'),
        searchId: 1,
        query: {
          pattern: need(1, 'a text'),
          isRegex: flags['regex'] === true,
          matchCase: flags['case'] === true,
          wholeWord: flags['word'] === true,
          ...(include && { include }),
          ...(exclude && { exclude })
        }
      }
    }
    case 'sessions': {
      const source = text(flags, 'source') as SessionSource | undefined
      return {
        type: 'searchSessions',
        query: args[0] ?? '',
        ...(source && { source }),
        ...limit,
        ...optionalNumber('offset', text(flags, 'offset'))
      }
    }
    case 'session':
      return {
        type: 'getSession',
        source: need(0, 'a source') as SessionSource,
        id: need(1, 'a session id'),
        ...optionalNumber('before', text(flags, 'before'))
      }
    case 'session-import': {
      const place = need(2, 'a project id, none or folder')
      return {
        type: 'importSession',
        source: need(0, 'a source') as SessionSource,
        id: need(1, 'a session id'),
        place:
          place === 'none'
            ? { type: 'noProject' }
            : place === 'folder'
              ? { type: 'folder' }
              : { type: 'project', projectId: place },
        resume: flags['resume'] === true
      }
    }
    default:
      return fail(`No command ${command}`)
  }
}

const decisions: Array<ApprovalDecision> = ['once', 'thread', 'deny']

const composerTarget = (flags: Flags, threadId: string | undefined): ComposerTarget => {
  const projectId = text(flags, 'project')
  const providerId = text(flags, 'provider')
  if (projectId !== undefined || threadId === undefined) {
    return { type: 'newThread', ...(projectId ? { projectId } : {}), ...(providerId ? { providerId } : {}) }
  }
  return { type: 'thread', threadId }
}

const changeScope = (value: string | undefined): ChangeScope => {
  if (value === undefined || value === 'thread') return { type: 'thread' }
  if (value === 'uncommitted') return { type: 'uncommitted' }
  return { type: 'turn', turn: Number(value) }
}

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
    case 'commands': {
      const target = composerTarget(flags, args[0])
      const { commands } = await run(client, { type: 'listComposerCommands', target })
      for (const { name, kind, argumentHint, inserts, description } of commands) {
        console.log(`/${name} ${argumentHint ?? ''} [${kind}${inserts ? ', inserts' : ''}] ${description}`)
      }
      return done()
    }
    case 'command':
      print(
        await run(client, {
          type: 'readComposerCommand',
          target: composerTarget(flags, args[0]),
          name: args[1] ?? fail('command needs a name')
        })
      )
      return done()
    case 'find': {
      const target = composerTarget(flags, flags.project ? undefined : args[0])
      const query = args.slice(flags.project ? 0 : 1).join(' ')
      const limit = text(flags, 'limit')
      print(await run(client, { type: 'searchFiles', target, query, ...(limit ? { limit: Number(limit) } : {}) }))
      return done()
    }
    case 'suggest': {
      const threadId = args[0] ?? fail('suggest needs a thread id')
      client.onEvent((event) => event.type === 'suggestedPromptsChanged' && print(event))
      await run(client, { type: 'watchThread', threadId })
      print(await run(client, { type: 'getSuggestedPrompts', threadId }))
      await new Promise((resolve) => setTimeout(resolve, Number(text(flags, 'seconds') ?? 0) * 1000))
      return done()
    }
    case 'queue':
      print(await run(client, { type: 'listQueued', threadId: args[0] ?? fail('queue needs a thread id') }))
      return done()
    case 'queue-edit':
      print(
        await run(client, {
          type: 'editQueued',
          threadId: args[0] ?? fail('queue-edit needs a thread id'),
          queuedId: args[1] ?? fail('queue-edit needs a queued id'),
          text: args.slice(2).join(' ')
        })
      )
      return done()
    case 'queue-remove':
    case 'queue-now':
      print(
        await run(client, {
          type: command === 'queue-now' ? 'sendQueuedNow' : 'removeQueued',
          threadId: args[0] ?? fail(`${command} needs a thread id`),
          queuedId: args[1] ?? fail(`${command} needs a queued id`)
        })
      )
      return done()
    case 'queue-move':
      print(
        await run(client, {
          type: 'moveQueued',
          threadId: args[0] ?? fail('queue-move needs a thread id'),
          queuedId: args[1] ?? fail('queue-move needs a queued id'),
          beforeId: args[2] ?? null
        })
      )
      return done()
    case 'choice':
      print(await run(client, { type: 'getThreadChoice', threadId: args[0] ?? fail('choice needs a thread id') }))
      return done()
    case 'choose': {
      const provider = text(flags, 'provider')
      const model = text(flags, 'model')
      const access = text(flags, 'access')
      print(
        await run(client, {
          type: 'setThreadChoice',
          threadId: args[0] ?? fail('choose needs a thread id'),
          ...(provider
            ? {
                model: {
                  providerId: provider,
                  model: model === 'default' ? null : (model ?? null),
                  effort: text(flags, 'effort') ?? null
                }
              }
            : {}),
          ...(access ? { access: access as AccessLevel } : {})
        })
      )
      return done()
    }
    case 'changes':
      print(
        await run(client, {
          type: 'getChanges',
          threadId: args[0] ?? fail('changes needs a thread id'),
          scope: changeScope(args[1])
        })
      )
      return done()
    case 'patch': {
      const { patch, ...rest } = await run(client, {
        type: 'getChangePatch',
        threadId: args[0] ?? fail('patch needs a thread id'),
        scope: changeScope(args[1]),
        path: args[2] ?? fail('patch needs a path')
      })
      print(rest)
      if (patch !== null) console.log(patch)
      return done()
    }
    case 'notes':
      print(
        await run(client, {
          type: 'sendReviewNotes',
          threadId: args[0] ?? fail('notes needs a thread id'),
          notes: JSON.parse(readFileSync(args[1] ?? fail('notes needs a JSON file'), 'utf8')) as Array<ReviewNoteInput>
        })
      )
      return done()
    case 'rename':
      print(
        await run(client, {
          type: 'renameThread',
          threadId: args[0] ?? fail('rename needs a thread id'),
          title: args.slice(1).join(' ')
        })
      )
      return done()
    case 'pin':
      print(
        await run(client, {
          type: 'pinThread',
          threadId: args[0] ?? fail('pin needs a thread id'),
          pinned: !flags.undo
        })
      )
      return done()
    case 'fork':
      print(
        await run(client, {
          type: 'forkThread',
          threadId: args[0] ?? fail('fork needs a thread id'),
          ...(args[1] ? { itemId: args[1] } : {})
        })
      )
      return done()
    case 'rewind':
      print(
        await run(client, {
          type: 'rewindThread',
          threadId: args[0] ?? fail('rewind needs a thread id'),
          itemId: args[1] ?? fail('rewind needs the id of a prompt'),
          restoreFiles: flags.files === true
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
    case 'bots':
      print((await run(client, { type: 'listBots' })).bots)
      return done()
    case 'bot-threads':
      print((await run(client, { type: 'listBotThreads' })).threads)
      return done()
    case 'bot':
      print((await run(client, { type: 'getBotHome', botId: args[0] ?? fail('bot needs a bot id') })).home)
      return done()
    case 'bot-chat':
      print(
        await run(client, {
          type: 'openBotChat',
          botId: args[0] ?? fail('bot-chat needs a bot id'),
          kind: flags.new ? 'new' : 'home'
        })
      )
      return done()
    case 'bot-picture':
    case 'bot-pause':
    case 'bot-mute':
    case 'bot-unread':
    case 'bot-look':
    case 'bot-done':
    case 'bot-hand':
    case 'bot-suggestion':
    case 'bot-trigger':
      print(
        await run(
          client,
          botAction(
            command,
            args[0] ?? fail(`${command} needs a bot id`),
            args[1],
            args[2],
            flags.undo === true,
            args[3]
          )
        )
      )
      return done()
    case 'bot-watch': {
      const botId = args[0] ?? fail('bot-watch needs a bot id')
      const seconds = Number(text(flags, 'seconds') ?? 30)
      const started = Date.now()
      const showHome = async () => {
        const { home } = await run(client, { type: 'getBotHome', botId })
        const items = home.board.map((item) => `${item.column}: ${item.title}`)
        console.log(
          `home: waiting ${home.waiting.length}, suggestions ${home.suggestions.length}, [${items.join('; ')}]`
        )
      }
      client.onEvent((event) => {
        const line = eventLine(event)
        if (line) console.log(`${((Date.now() - started) / 1000).toFixed(2).padStart(6)}s ${line}`)
        const isChanged = event.type === 'botHomeChanged' && event.botId === botId
        if (isChanged || (event.type === 'desktopStatus' && event.ready)) void showHome()
      })
      await showHome()
      await new Promise((resolve) => setTimeout(resolve, seconds * 1000))
      return done()
    }
    case 'inbox':
      print((await run(client, { type: 'getInbox' })).inbox)
      return done()
    case 'jobs': {
      const find = text(flags, 'find')
      const { cards, ...rest } = await (find
        ? run(client, { type: 'searchJobs', text: find })
        : flags.finished
          ? run(client, { type: 'listFinishedJobs', offset: 0 })
          : run(client, { type: 'getJobBoard' }))
      for (const card of cards) console.log(jobLine(card))
      if ('omitted' in rest) console.log(rest.state.factory.text, JSON.stringify(rest.state.counts))
      return done()
    }
    case 'jobs-state':
      print((await run(client, { type: 'getJobBoard' })).state)
      return done()
    case 'job-options':
      print(await run(client, { type: 'getJobOptions' }))
      return done()
    case 'jobs-seen':
      print(await run(client, { type: 'dismissJobsAway' }))
      return done()
    case 'job':
    case 'job-report':
    case 'job-changes':
    case 'job-patch':
    case 'job-list':
    case 'job-add':
    case 'job-edit':
    case 'job-copy':
    case 'job-from':
    case 'job-follow':
    case 'job-when':
    case 'job-queue':
    case 'job-preview':
    case 'job-act':
    case 'job-undo':
    case 'jobs-merge':
    case 'jobs-merge-cancel':
    case 'jobs-merge-undo':
    case 'jobs-merge-keep':
    case 'factory':
      print(await run(client, jobCommand(command, args, flags)))
      return done()
    case 'jobs-watch': {
      const jobId = args[0]
      const started = Date.now()
      client.onEvent((event) => {
        const line = eventLine(event)
        const isJobs = event.type === 'jobsChanged' || event.type === 'jobChanged'
        if (isJobs && line) console.log(`${((Date.now() - started) / 1000).toFixed(2).padStart(6)}s ${line}`)
        if (event.type === 'jobChanged' && jobId) void run(client, { type: 'getJob', jobId })
      })
      await run(client, { type: 'getJobBoard' })
      if (jobId) await run(client, { type: 'getJob', jobId })
      await new Promise((resolve) => setTimeout(resolve, Number(text(flags, 'seconds') ?? 30) * 1000))
      return done()
    }
    case 'issue-sources':
      print((await run(client, { type: 'getIssueSources' })).sources)
      return done()
    case 'issues':
    case 'issue':
    case 'issue-labels':
    case 'issue-jobs':
      print(await run(client, issueCommand(command, args, flags)))
      return done()
    case 'pause-all':
    case 'automation':
    case 'automation-templates':
    case 'automation-new':
    case 'automation-review':
    case 'automation-make':
    case 'automation-save':
    case 'automation-test':
    case 'automation-copy':
    case 'automation-delete':
    case 'automation-suggests':
    case 'automation-improve':
    case 'proposal':
    case 'bot-triggers':
      print(await run(client, automationCommand(command, args, flags)))
      return done()
    case 'project':
    case 'project-picture':
    case 'project-set':
    case 'project-remove':
    case 'folders':
    case 'project-add':
    case 'worktrees':
    case 'worktree-remove':
    case 'worktree-merge':
    case 'worktree-parent':
    case 'worktree-keep':
    case 'worktree-back':
      print(await run(client, placeCommand(command, args, flags)))
      return done()
    case 'search':
    case 'grep':
    case 'sessions':
    case 'session':
    case 'session-import':
      print(await run(client, findCommand(command, args, flags)))
      return done()
    case 'simulators':
    case 'sim-open':
    case 'sim-close':
    case 'settings':
    case 'setting':
    case 'models':
    case 'model':
    case 'push':
    case 'push-on':
    case 'push-off':
    case 'push-open':
      print(await run(client, macCommand(command, args)))
      return done()
    case 'sim-watch':
      await watchSimulator(client, args[0] ?? fail('sim-watch needs a device id'), args.slice(1), flags)
      return done()
    case 'request': {
      if (args.length === 0) fail('request needs a command as JSON')
      client.onEvent((event) => {
        const line = eventLine(event)
        if (line) console.log(line)
      })
      for (const arg of args) {
        const asked = JSON.parse(arg.startsWith('@') ? readFileSync(arg.slice(1), 'utf8') : arg) as
          | Command
          | Array<Command>
        for (const one of Array.isArray(asked) ? asked : [asked]) {
          try {
            print(await client.request(one))
          } catch (error) {
            console.log(describeFailure(error))
          }
        }
      }
      await new Promise((resolve) => setTimeout(resolve, Number(text(flags, 'seconds') ?? 0) * 1000))
      return done()
    }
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
    case 'get': {
      const [projectId = fail('get needs a project id'), path = fail('get needs a path')] = args
      const target = args[2] ?? fail('get needs a file to write')
      const parts: Array<Buffer> = []
      for (let offset = 0; ;) {
        const piece = await run(client, { type: 'filePiece', projectId, path, offset })
        const bytes = Buffer.from(piece.data, 'base64')
        parts.push(bytes)
        offset += bytes.length
        if (bytes.length === 0 || offset >= piece.size) break
      }
      writeFileSync(target, Buffer.concat(parts))
      console.log(`${parts.length} pieces, ${Buffer.concat(parts).length} bytes`)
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
