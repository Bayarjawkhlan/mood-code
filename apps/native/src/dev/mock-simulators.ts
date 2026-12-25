import type {
  Command,
  CommandResult,
  Event,
  ProtocolError,
  SimulatorInput,
  SimulatorNote,
  SimulatorView
} from '@mood-code/protocol'

import { type Rect, drawPicture } from '@/dev/mock-picture'

type Answer = { result: CommandResult } | { error: ProtocolError }

type Screen = {
  width: number
  height: number
  page: number | null
  typed: number
  locked: boolean
  scroll: number
  mark: { x: number; y: number } | null
}

const PALETTE = [
  0xf5f4ef, 0xffffff, 0x1c1b19, 0x8a877f, 0xd9d6cc, 0x4f6bed, 0x2f9e6e, 0xe0a030, 0xd5534a, 0x9a5fd0, 0x000000, 0x35bcd0
]
const [PAPER, WHITE, INK, GREY, LINE, BLUE, GREEN, YELLOW, RED, VIOLET, BLACK, SKY] = PALETTE.keys()
const COLORS = [BLUE, GREEN, YELLOW, RED, VIOLET, SKY].map((color) => color ?? 0)

const FIRST_INPUT_MS = 9000
const FAST_CHECK_MS = 700
const STILL_MS = 2000
const WAIT_LIMIT = 8

const refuse = (message: string, code: ProtocolError['code'] = 'invalidState'): Answer => ({
  error: { code, message, retryable: code === 'rateLimited' }
})

const NOTES: SimulatorNote[] = [
  {
    platform: 'android',
    text: 'The Android emulator is not installed, so a device that is off cannot start. Add it in Android Studio, under SDK Manager.'
  }
]

const DEVICES: SimulatorView[] = [
  {
    id: 'sim-pro',
    platform: 'ios',
    name: 'iPhone 18 Pro',
    runtime: 'iOS 27.0',
    state: 'booted',
    kind: 'phone',
    takesInput: true
  },
  {
    id: 'sim-pad',
    platform: 'ios',
    name: 'iPad Air 13-inch (M4)',
    runtime: 'iPadOS 27.0',
    state: 'booted',
    kind: 'tablet',
    takesInput: true,
    usedBy: [{ threadId: 't-signing', name: 'Rotate the Updater Signing Key' }]
  },
  {
    id: 'sim-17',
    platform: 'ios',
    name: 'iPhone 17',
    runtime: 'iOS 26.4',
    state: 'booting',
    kind: 'phone',
    takesInput: true
  },
  {
    id: 'sim-se',
    platform: 'ios',
    name: 'iPhone SE (3rd generation)',
    runtime: 'iOS 26.4',
    state: 'shutdown',
    kind: 'phone',
    takesInput: true
  },
  {
    id: 'sim-watch',
    platform: 'ios',
    name: 'Apple Watch Series 12 (46mm)',
    runtime: 'watchOS 27.0',
    state: 'shutdown',
    kind: 'watch',
    takesInput: false
  },
  {
    id: 'sim-tv',
    platform: 'ios',
    name: 'Apple TV 4K',
    runtime: 'tvOS 27.0',
    state: 'shuttingDown',
    kind: 'tv',
    takesInput: false
  },
  {
    id: 'avd-pixel',
    platform: 'android',
    name: 'Pixel 10',
    runtime: 'Android 17',
    state: 'booted',
    kind: 'phone',
    takesInput: true
  },
  {
    id: 'avd-tablet',
    platform: 'android',
    name: 'Medium Tablet',
    runtime: 'Android 16',
    state: 'unknown',
    kind: 'tablet',
    takesInput: true
  }
]

const SIZES: Record<string, [number, number]> = {
  'sim-pad': [440, 330],
  'sim-se': [248, 440],
  'sim-watch': [208, 248],
  'sim-tv': [440, 248],
  'avd-pixel': [198, 440]
}

const LETTER = 7

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

const text = (x: number, y: number, length: number, color: number, height = 4): Rect[] =>
  Array.from({ length }, (_, index) => ({ x: x + index * LETTER, y, width: index % 4 === 3 ? 3 : 5, height, color }))

function draw({ width, height, page, typed, locked, scroll, mark }: Screen) {
  if (locked) return drawPicture(width, height, PALETTE, [{ x: 0, y: 0, width, height, color: BLACK ?? 0 }])
  const ink = INK ?? 0
  const rows = Math.ceil(height / 46)
  const list = Array.from({ length: rows }, (_, index) => {
    const y = 74 + index * 46
    const color = COLORS[(index + scroll) % COLORS.length] ?? ink
    return [
      { x: 10, y, width: width - 20, height: 38, color: WHITE ?? 0 },
      { x: 18, y: y + 9, width: 20, height: 20, color },
      ...text(48, y + 10, 7 + ((index + scroll) % 4), ink),
      ...text(48, y + 22, 10 + ((index * 3 + scroll) % 5), GREY ?? 0, 3)
    ]
  }).flat()
  const detail =
    page === null
      ? []
      : [
          { x: 0, y: 62, width, height, color: PAPER ?? 0 },
          { x: 14, y: 76, width: width - 28, height: 110, color: COLORS[page % COLORS.length] ?? ink },
          ...[0, 1, 2, 3, 4].flatMap((line) => text(16, 204 + line * 14, 22 - line * 2, GREY ?? 0)),
          { x: 14, y: 296, width: width - 28, height: 30, color: WHITE ?? 0 },
          ...text(22, 309, Math.min(typed, 24), ink)
        ]
  const rects: Rect[] = [
    ...list,
    ...detail,
    { x: 0, y: 0, width, height: 62, color: PAPER ?? 0 },
    ...text(14, 14, 4, ink),
    { x: width - 34, y: 13, width: 20, height: 7, color: ink },
    ...text(14, 40, page === null ? 9 : 6, ink, 9),
    { x: 0, y: 61, width, height: 1, color: LINE ?? 0 },
    { x: width / 2 - 34, y: height - 9, width: 68, height: 3, color: ink }
  ]
  if (mark) rects.push({ x: mark.x * width - 4, y: mark.y * height - 4, width: 8, height: 8, color: RED ?? 0 })
  return drawPicture(width, height, PALETTE, rects)
}

export function createMockSimulators() {
  let devices = DEVICES
  const screens = new Map<string, Screen>()
  let isEngineReady = false
  let hasEndedOnce = false
  let waiting = 0

  const change = (id: string, patch: Partial<SimulatorView>) => {
    devices = devices.map((device) => (device.id === id ? { ...device, ...patch } : device))
  }
  setTimeout(() => change('sim-tv', { state: 'shutdown' }), 12_000)

  const screenOf = (id: string): Screen => {
    const known = screens.get(id)
    if (known) return known
    const [width, height] = SIZES[id] ?? [202, 440]
    const screen: Screen = { width, height, page: null, typed: 0, locked: false, scroll: 0, mark: null }
    screens.set(id, screen)
    return screen
  }

  const act = (id: string, input: SimulatorInput) => {
    const screen = screenOf(id)
    const put = (patch: Partial<Screen>) => screens.set(id, { ...screen, ...patch })
    switch (input.type) {
      case 'tap': {
        const y = input.y * screen.height
        const page = screen.page === null && y > 74 ? Math.floor((y - 74) / 46) + screen.scroll : screen.page
        return put({ mark: input, page: screen.page !== null && y < 62 ? null : page, typed: 0 })
      }
      case 'swipe':
        return put({
          mark: { x: input.toX, y: input.toY },
          scroll: Math.max(0, screen.scroll + (input.fromY > input.toY ? 3 : -3))
        })
      case 'text':
        return put({ typed: screen.typed + input.text.length })
      case 'openUrl':
        return put({ page: 4, mark: null })
      case 'key':
        if (input.key === 'lock' || input.key === 'unlock') return put({ locked: input.key === 'lock' })
        return input.key === 'enter' ? undefined : put({ page: null, typed: 0, mark: null })
    }
  }

  // One phone's connection, which watches one device at a time.
  const connect = (send: (event: Event) => void) => {
    let watched: { id: string; timer: ReturnType<typeof setInterval> } | null = null
    let last = Promise.resolve()

    const stop = () => {
      if (watched) clearInterval(watched.timer)
      watched = null
    }

    const watch = (id: string) => {
      stop()
      let drawn: Screen | null = null
      let toldAt = 0
      let count = 0
      const look = () => {
        const now = Date.now()
        const screen = screenOf(id)
        if (devices.find((device) => device.id === id)?.state !== 'booted') {
          stop()
          send({ type: 'simulatorWatchEnded', deviceId: id, reason: 'shutDown' })
          return
        }
        if (id === 'sim-17' && !hasEndedOnce && ++count > 14) {
          hasEndedOnce = true
          stop()
          send({
            type: 'simulatorWatchEnded',
            deviceId: id,
            reason: 'failed',
            message: 'The simulator did not answer three times in a row.'
          })
          return
        }
        // This one goes silent for a while, as a computer under load does.
        if (id === 'sim-se' && ++count > 6 && count < 24) return
        if (screen !== drawn) {
          drawn = screen
          toldAt = now
          const { width, height } = screen
          const scale = 1100 / Math.max(width, height)
          send({
            type: 'simulatorPicture',
            deviceId: id,
            at: now,
            width: Math.round(width * scale),
            height: Math.round(height * scale),
            picture: draw(screen)
          })
        } else if (now - toldAt >= STILL_MS) {
          toldAt = now
          send({ type: 'simulatorUnchanged', deviceId: id, at: now })
        }
      }
      watched = { id, timer: setInterval(look, FAST_CHECK_MS) }
    }

    const input = async (id: string, value: SimulatorInput): Promise<Answer> => {
      await wait(isEngineReady ? 1100 + Math.random() * 900 : FIRST_INPUT_MS)
      isEngineReady = true
      if (watched?.id !== id) return refuse('This simulator is no longer watched.')
      const user = devices.find((device) => device.id === id)?.usedBy?.[0]
      if (user && value.type !== 'key')
        return refuse(
          `“${user.name}” is using this device with another app than the one in front. Wait until it is done.`
        )
      act(id, value)
      return { result: { type: 'sendSimulatorInput' } }
    }

    const answer = (command: Command): Answer | Promise<Answer> | null => {
      const device = 'deviceId' in command ? devices.find(({ id }) => id === command.deviceId) : undefined
      if ('deviceId' in command && !device) return refuse('That simulator is not on this computer.', 'notFound')
      switch (command.type) {
        case 'listSimulators':
          return { result: { type: 'listSimulators', simulators: devices, notes: NOTES } }
        case 'openSimulator': {
          if (!device || device.state === 'booted') return { result: { type: 'openSimulator' } }
          if (device.platform === 'android') return refuse('The Android emulator is not installed.')
          change(device.id, { state: 'booting' })
          return wait(7000).then((): Answer => {
            change(device.id, { state: 'booted' })
            return { result: { type: 'openSimulator' } }
          })
        }
        case 'shutDownSimulator':
          if (device) {
            const { usedBy: _gone, ...rest } = device
            devices = devices.map((other) => (other.id === device.id ? { ...rest, state: 'shutdown' } : other))
            screens.delete(device.id)
          }
          return { result: { type: 'shutDownSimulator' } }
        case 'watchSimulator':
          if (device?.state !== 'booted') return refuse(`${device?.name ?? 'It'} is not running.`)
          watch(device.id)
          return { result: { type: 'watchSimulator' } }
        case 'unwatchSimulator':
          stop()
          return { result: { type: 'unwatchSimulator' } }
        case 'sendSimulatorInput': {
          if (watched?.id !== command.deviceId) return refuse('Watch that simulator first.')
          if (waiting >= WAIT_LIMIT) return refuse('Too many inputs are waiting.', 'rateLimited')
          waiting += 1
          const done = last.then(() => input(command.deviceId, command.input)).finally(() => (waiting -= 1))
          last = done.then(() => undefined)
          return done
        }
        default:
          return null
      }
    }
    return { answer, stop }
  }
  return { connect }
}
