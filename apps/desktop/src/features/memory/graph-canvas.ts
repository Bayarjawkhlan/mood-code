import { forceLink, forceManyBody, forceSimulation, forceX, forceY } from 'd3-force'
import type { SimulationLinkDatum } from 'd3-force'
import { prefersReducedMotion } from '@/lib/motion'
import { GRAPH_DEFAULTS } from './constants'
import {
  chooseLabels,
  dotRadius,
  fitView,
  hitTest,
  isDark,
  labelOpacity,
  neighboursOf,
  readableOn,
  soulRadius,
  startPositions,
  stepTo,
  toScreen,
  toWorld,
  zoomAt
} from './graph'
import { rgbCss as css, paintPicture } from './soul-pictures'
import type {
  FolderId,
  GraphColor,
  GraphEdge,
  GraphNode,
  GraphPositions,
  GraphSettings,
  GraphView,
  LabelBox,
  Point,
  Rgb,
  VisibleGraph
} from './types'

type Dot = GraphNode & {
  x: number
  y: number
  vx?: number
  vy?: number
  fx?: number | null
  fy?: number | null
  radius: number
  text: string
  textWidth: number
  isAbove: boolean
  // 0 to 1, eased towards their targets while frames run.
  grown: number
  lit: number
  shown: number
  shownTarget: number
}

type Line = SimulationLinkDatum<Dot> & {
  source: Dot
  target: Dot
  kind: GraphEdge['kind']
  lit: number
  glow: number
}

type Theme = {
  background: Rgb
  foreground: Rgb
  link: string
  related: string
  signal: string
  hollow: string
  text: string
  folders: ReadonlyMap<FolderId, Rgb>
  dot: (node: GraphNode, lit: number) => string
}

type GraphCanvasOptions = {
  // The small graph under a note: it lays out before it shows and leaves plain scrolling to the page.
  isSmall: boolean
  view: GraphView | null
  onHover: (id: string | null) => void
  onOpen: (id: string) => void
  onBackground: () => void
  onPositions: (positions: GraphPositions) => void
  onBusy: (busy: boolean) => void
  onSwatches: (swatches: ReadonlyMap<FolderId, string>) => void
}

type Motion =
  | { kind: 'zoom'; at: Point; zoom: number }
  | { kind: 'glide'; vx: number; vy: number }
  | { kind: 'travel'; from: GraphView; to: GraphView; started: number }

const SETTLED = 0.001
const TICKS_TO_SETTLE = 240
const TICK_MS = 1000 / 60
const TRAVEL_MS = 320
const DRAG_SLOP = 3
const HIT_SLOP = 5
const TITLE_CHARS = 34
const LEVELS = 8
const DIMMED = 0.16
const FONT_PX = 11.5
const FIT_PADDING = 56
const SLICE_MS = 10
const NEARLY_SETTLED = 0.08
// Drawn without a graphics card, one path with thousands of crossing lines takes many times as long as many short ones.
const LINES_PER_PATH = 100
const PULLS = { link: 1.4, part: 4, related: 0.7 } as const
// A soul keeps room for its notes around it.
const SOUL_PUSH = 3

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value))

const blend = (from: Rgb, to: Rgb, share: number): Rgb => [
  Math.round(from[0] + (to[0] - from[0]) * share),
  Math.round(from[1] + (to[1] - from[1]) * share),
  Math.round(from[2] + (to[2] - from[2]) * share)
]

// A token can hold color-mix(), so the browser resolves it on an element and paints it to get plain numbers.
const readTokens = (host: HTMLElement, names: ReadonlyArray<string>): Map<string, Rgb> => {
  const probe = document.createElement('span')
  probe.style.display = 'none'
  host.append(probe)
  const canvas = document.createElement('canvas')
  canvas.width = 1
  canvas.height = 1
  const context = canvas.getContext('2d', { willReadFrequently: true })
  const colors = new Map<string, Rgb>()
  for (const name of names) {
    probe.style.color = name.startsWith('--') ? `var(${name})` : name
    if (!context) continue
    context.clearRect(0, 0, 1, 1)
    context.fillStyle = getComputedStyle(probe).color
    context.fillRect(0, 0, 1, 1)
    const [red = 0, green = 0, blue = 0] = context.getImageData(0, 0, 1, 1).data
    colors.set(name, [red, green, blue])
  }
  probe.remove()
  return colors
}

const DOT_CONTRAST = 4.5

const readTheme = (host: HTMLElement, colors: ReadonlyMap<FolderId, GraphColor>): Theme => {
  const names = ['--background', '--foreground', '--fg2', '--muted-foreground', '--signal']
  for (const color of colors.values()) {
    if ('token' in color) names.push(color.token)
    else names.push(color.light, color.dark)
  }
  const tokens = readTokens(host, names)
  const read = (name: string): Rgb => tokens.get(name) ?? [128, 128, 128]
  const background = read('--background')
  const foreground = read('--foreground')
  const dark = isDark(background)
  const folders = new Map(
    [...colors].map(([folder, color]) => {
      const raw = 'token' in color ? read(color.token) : read(dark ? color.dark : color.light)
      return [folder, readableOn(raw, background, DOT_CONTRAST)] as const
    })
  )
  const muted = read('--muted-foreground')
  const tag = read('--fg2')
  const cache = new Map<string, string>()
  return {
    background,
    foreground,
    link: css(blend(background, foreground, dark ? 0.34 : 0.38)),
    related: css(blend(background, foreground, dark ? 0.26 : 0.32)),
    signal: css(read('--signal')),
    hollow: css(muted),
    text: css(read('--fg2')),
    folders,
    // Dimmed dots are mixed into the background instead of made see-through, or the lines under them would show.
    dot: (node, lit) => {
      const key = `${node.kind === 'tag' ? '#' : node.folder}/${lit}`
      const known = cache.get(key)
      if (known) return known
      const color = node.kind === 'tag' ? tag : (folders.get(node.folder) ?? muted)
      const painted = css(blend(background, color, DIMMED + (1 - DIMMED) * lit))
      cache.set(key, painted)
      return painted
    }
  }
}

type PinchEvent = Event & { scale: number; clientX: number; clientY: number }

const isPinch = (event: Event): event is PinchEvent =>
  'scale' in event && typeof event.scale === 'number' && 'clientX' in event && 'clientY' in event

const shorten = (title: string) =>
  title.length > TITLE_CHARS ? `${title.slice(0, TITLE_CHARS - 1).trimEnd()}…` : title

const level = (value: number) => Math.round(value * LEVELS) / LEVELS

const grouped = <Item>(items: Iterable<Item>, keyOf: (item: Item) => string | null) => {
  const groups = new Map<string, Array<Item>>()
  for (const item of items) {
    const key = keyOf(item)
    if (key === null) continue
    const group = groups.get(key)
    if (group) group.push(item)
    else groups.set(key, [item])
  }
  return groups
}

export type GraphCanvas = ReturnType<typeof createGraphCanvas>

export const createGraphCanvas = (canvas: HTMLCanvasElement, options: GraphCanvasOptions) => {
  const context = canvas.getContext('2d')

  let dots: Array<Dot> = []
  let lines: Array<Line> = []
  let byId = new Map<string, Dot>()
  let neighbours = new Map<string, Set<string>>()
  let signature: string | null = null
  let settings: GraphSettings = GRAPH_DEFAULTS
  let colors: ReadonlyMap<FolderId, GraphColor> = new Map()
  let theme = readTheme(canvas.parentElement ?? document.body, colors)
  let family = getComputedStyle(canvas).fontFamily

  let size = { width: 0, height: 0 }
  let ratio = 1
  let view: GraphView = options.view ?? { x: 0, y: 0, zoom: 1 }
  let isPlaced = options.view !== null
  let motion: Motion | null = null
  let follows = false

  let hovered: string | null = null
  let focused: string | null = null
  let selected: string | null = null
  let selectedAt = -Infinity
  let matches: ReadonlySet<string> | null = null

  let frame = 0
  let last = 0
  let owedMs = 0
  let isLaying = false
  let isPinned = false
  let isMoved = false
  let isQuiet = false
  let quietTimer: ReturnType<typeof setTimeout> | undefined
  let labelsAt = -Infinity
  let areLabelsStale = true
  let isLightStale = true
  let areSizesStale = true
  let isDestroyed = false
  let avatars: ReadonlyMap<FolderId, Element> = new Map()
  let pictures = new Map<FolderId, { avatar: Element; look: string; canvas: HTMLCanvasElement }>()

  const links = forceLink<Dot, Line>().id((dot) => dot.id)
  const charge = forceManyBody<Dot>()
  const pullX = forceX<Dot>(0)
  const pullY = forceY<Dot>(0)
  const simulation = forceSimulation<Dot, Line>([])
    .alphaMin(SETTLED)
    .alphaDecay(1 - SETTLED ** (1 / TICKS_TO_SETTLE))
    .force('links', links)
    .force('charge', charge)
    .force('x', pullX)
    .force('y', pullY)
    .stop()

  const applyForces = () => {
    const count = (id: string) => neighbours.get(id)?.size ?? 1
    links
      .distance((line) => settings.length * (line.kind === 'related' ? 1.2 : 1))
      .strength((line) =>
        Math.min(1, (settings.pull * PULLS[line.kind]) / Math.min(count(line.source.id), count(line.target.id)))
      )
    charge.strength((dot) => -settings.push * 16 * (dot.isSoul ? SOUL_PUSH : 1))
    pullX.strength(settings.centre * 0.14)
    pullY.strength(settings.centre * 0.14)
  }

  const request = () => {
    if (frame !== 0 || isDestroyed || document.hidden || isQuiet) return
    frame = requestAnimationFrame(run)
  }

  const savePositions = () => {
    if (!isMoved || options.isSmall) return
    isMoved = false
    options.onPositions(
      Object.fromEntries(
        dots
          .filter((dot) => dot.kind === 'note')
          .map((dot) => [dot.id, [Math.round(dot.x * 10) / 10, Math.round(dot.y * 10) / 10] as const])
      )
    )
  }

  const isUnsettled = () => isLaying && !isPinned && simulation.alpha() > NEARLY_SETTLED

  const finishLayout = () => {
    isLaying = false
    follows = false
    if (isPinned) {
      isPinned = false
      for (const dot of dots) {
        dot.fx = null
        dot.fy = null
      }
    }
    areLabelsStale = true
    savePositions()
  }

  const fitted = (): GraphView => fitView(dots, size, options.isSmall ? 34 : FIT_PADDING, options.isSmall ? 1.3 : 1.6)

  // The layout runs in slices with nothing drawn, so a big vault never blocks the page.
  const layOutQuietly = () => {
    clearTimeout(quietTimer)
    isQuiet = true
    options.onBusy(true)
    const slice = () => {
      const until = performance.now() + SLICE_MS
      while (simulation.alpha() > SETTLED && performance.now() < until) simulation.tick()
      if (simulation.alpha() > SETTLED) {
        quietTimer = setTimeout(slice)
        return
      }
      isQuiet = false
      finishLayout()
      if (!isPlaced && size.width > 0) {
        view = fitted()
        isPlaced = true
      }
      options.onBusy(false)
      request()
    }
    slice()
  }

  const layOut = (alpha: number) => {
    isMoved = true
    isLaying = true
    simulation.alpha(alpha)
    if (options.isSmall || prefersReducedMotion()) layOutQuietly()
    else request()
  }

  const measure = () => {
    if (!context) return
    context.font = `${FONT_PX * settings.textSize}px ${family}`
    for (const dot of dots) {
      dot.text = shorten(dot.title)
      dot.textWidth = context.measureText(dot.text).width
    }
    areLabelsStale = true
  }

  const updateSizes = () => {
    areSizesStale = false
    for (const dot of dots) {
      dot.radius = dot.isSoul
        ? soulRadius(settings.dotSize, view.zoom)
        : dotRadius(dot.weight, settings.dotSize, view.zoom)
    }
  }

  const active = () => hovered ?? focused

  const updateLabels = (now: number) => {
    areLabelsStale = false
    labelsAt = now
    const centre = active()
    const near = centre === null ? null : neighbours.get(centre)
    const height = FONT_PX * settings.textSize + 4
    const boxes: Array<LabelBox> = []
    const opacity = new Map<string, number>()
    for (const dot of dots) {
      const isNear = dot.id === centre || (near?.has(dot.id) ?? false)
      const isMatch = matches?.has(dot.id) ?? false
      const always = isNear || dot.id === selected
      const strength =
        always || isMatch || dot.isSoul ? 1 : labelOpacity(view.zoom * (options.isSmall ? 1.6 : 1), dot.weight)
      if (strength <= 0) continue
      opacity.set(dot.id, strength)
      boxes.push({
        id: dot.id,
        left: dot.x * view.zoom - dot.textWidth / 2 - 3,
        top: dot.y * view.zoom + dot.radius + 2,
        topAbove: dot.y * view.zoom - dot.radius - 2 - height,
        width: dot.textWidth + 6,
        height,
        priority: dot.weight + (dot.id === centre ? 1000 : 0) + (isMatch ? 500 : 0) + (dot.isSoul ? 250 : 0),
        always,
        ...(dot.isSoul && { isOverNotes: true })
      })
    }
    const taken = dots.map((dot) => ({
      left: dot.x * view.zoom - dot.radius,
      top: dot.y * view.zoom - dot.radius,
      width: dot.radius * 2,
      height: dot.radius * 2,
      isNote: !dot.isSoul
    }))
    const chosen = chooseLabels(boxes, taken)
    for (const dot of dots) {
      const place = chosen.get(dot.id)
      dot.shownTarget = place ? (opacity.get(dot.id) ?? 0) : 0
      if (!place || dot.isAbove === (place === 'above')) continue
      dot.isAbove = place === 'above'
      dot.shown = 0
    }
  }

  const ease = (value: number, target: number, share: number) => {
    const next = value + (target - value) * share
    return Math.abs(target - next) < 0.02 ? target : next
  }

  const animate = (elapsed: number): boolean => {
    const share = prefersReducedMotion() ? 1 : 1 - Math.exp(-elapsed / 55)
    const centre = active()
    const near = centre === null ? null : neighbours.get(centre)
    let isActive = false
    if (isLightStale) {
      for (const dot of dots) {
        const isLit =
          centre === null ? (matches?.has(dot.id) ?? true) : dot.id === centre || (near?.has(dot.id) ?? false)
        dot.lit = ease(dot.lit, isLit ? 1 : 0, share)
        isActive ||= dot.lit !== (isLit ? 1 : 0)
      }
      for (const line of lines) {
        const touches = line.source.id === centre || line.target.id === centre
        const isLit =
          centre === null ? matches === null || (matches.has(line.source.id) && matches.has(line.target.id)) : touches
        line.lit = ease(line.lit, isLit ? 1 : 0, share)
        line.glow = ease(line.glow, touches ? 1 : 0, share)
        isActive ||= line.lit !== (isLit ? 1 : 0) || line.glow !== (touches ? 1 : 0)
      }
      isLightStale = isActive
    }
    for (const dot of dots) {
      if (dot.shown !== dot.shownTarget) {
        dot.shown = ease(dot.shown, dot.shownTarget, share)
        isActive ||= dot.shown !== dot.shownTarget
      }
      if (dot.grown < 1) {
        dot.grown = prefersReducedMotion() ? 1 : Math.min(1, dot.grown + elapsed / 360)
        isActive ||= dot.grown < 1
      }
    }
    return isActive
  }

  const setView = (next: GraphView) => {
    if (next.zoom !== view.zoom) {
      areLabelsStale = true
      areSizesStale = true
    }
    view = next
  }

  const move = (now: number, elapsed: number): boolean => {
    if (follows) {
      const target = fitted()
      const share = 1 - Math.exp(-elapsed / 140)
      setView({
        x: view.x + (target.x - view.x) * share,
        y: view.y + (target.y - view.y) * share,
        zoom: view.zoom + (target.zoom - view.zoom) * share
      })
    }
    switch (motion?.kind) {
      case undefined:
        return false
      case 'zoom': {
        const share = prefersReducedMotion() ? 1 : 1 - Math.exp(-elapsed / 45)
        const zoom = view.zoom * (motion.zoom / view.zoom) ** share
        const isDone = Math.abs(Math.log(motion.zoom / zoom)) < 0.002
        setView(zoomAt(view, motion.at, isDone ? motion.zoom : zoom))
        if (isDone) motion = null
        return !isDone
      }
      case 'glide': {
        const slow = Math.exp(-elapsed / 170)
        setView({ ...view, x: view.x + motion.vx * elapsed, y: view.y + motion.vy * elapsed })
        motion = { ...motion, vx: motion.vx * slow, vy: motion.vy * slow }
        if (Math.hypot(motion.vx, motion.vy) < 0.02) motion = null
        return motion !== null
      }
      case 'travel': {
        const { from, to, started } = motion
        const share = prefersReducedMotion() ? 1 : clamp((now - started) / TRAVEL_MS, 0, 1)
        const eased = 1 - (1 - share) ** 3
        const middle = { x: size.width / 2, y: size.height / 2 }
        const [start, end] = [toWorld(from, middle), toWorld(to, middle)]
        const zoom = from.zoom * (to.zoom / from.zoom) ** eased
        const world = { x: start.x + (end.x - start.x) * eased, y: start.y + (end.y - start.y) * eased }
        setView(share === 1 ? to : { x: middle.x - world.x * zoom, y: middle.y - world.y * zoom, zoom })
        if (share === 1) motion = null
        return share < 1
      }
    }
  }

  const strokeLines = (group: ReadonlyArray<Line>) => {
    if (!context) return
    context.beginPath()
    let traced = 0
    for (const { source, target } of group) {
      const [x1, y1] = [source.x * view.zoom + view.x, source.y * view.zoom + view.y]
      const [x2, y2] = [target.x * view.zoom + view.x, target.y * view.zoom + view.y]
      if (
        (x1 < 0 && x2 < 0) ||
        (y1 < 0 && y2 < 0) ||
        (x1 > size.width && x2 > size.width) ||
        (y1 > size.height && y2 > size.height)
      ) {
        continue
      }
      context.moveTo(x1, y1)
      context.lineTo(x2, y2)
      traced += 1
      if (traced % LINES_PER_PATH > 0) continue
      context.stroke()
      context.beginPath()
    }
    context.stroke()
  }

  const drawLines = () => {
    if (!context) return
    const dash = [3, 3.5]
    const width = settings.lineSize * clamp(view.zoom ** 0.4, 0.5, 1.4)
    context.lineWidth = width
    for (const [key, group] of grouped(lines, (line) => `${line.kind}/${level(line.lit)}`)) {
      const [kind, lit] = key.split('/')
      context.globalAlpha = 0.14 + 0.86 * Number(lit)
      context.strokeStyle = kind === 'link' ? theme.link : theme.related
      context.setLineDash(kind === 'related' ? dash : [])
      strokeLines(group)
    }
    context.strokeStyle = theme.signal
    for (const [key, group] of grouped(lines, (line) =>
      line.glow > 0.05 ? `${line.kind}/${level(line.glow)}` : null
    )) {
      const [kind, glow] = key.split('/')
      context.globalAlpha = Number(glow) * (kind === 'link' ? 0.9 : 0.7)
      context.setLineDash(kind === 'related' ? dash : [])
      strokeLines(group)
    }
    context.setLineDash([])
    context.globalAlpha = 1
  }

  const isOnScreen = (dot: Dot, margin: number) => {
    const { x, y } = toScreen(view, dot)
    return x > -margin && y > -margin && x < size.width + margin && y < size.height + margin
  }

  const trace = (dot: Dot, extra: number) => {
    if (!context) return
    const { x, y } = toScreen(view, dot)
    const radius = Math.max(0, dot.radius * (1 - (1 - dot.grown) ** 3) + extra)
    if (dot.kind === 'tag') {
      const side = radius * 1.6
      context.rect(x - side / 2, y - side / 2, side, side)
      return
    }
    context.moveTo(x + radius, y)
    context.arc(x, y, radius, 0, Math.PI * 2)
  }

  const drawDots = () => {
    if (!context) return
    const shown = dots.filter((dot) => isOnScreen(dot, dot.radius))
    const solid = shown.filter((dot) => dot.kind !== 'missing' && !(dot.isSoul && pictures.has(dot.folder)))
    for (const [color, group] of grouped(solid, (dot) => theme.dot(dot, level(dot.lit)))) {
      context.fillStyle = color
      context.beginPath()
      for (const dot of group) trace(dot, 0)
      context.fill()
    }
    const hollow = shown.filter((dot) => dot.kind === 'missing')
    if (hollow.length > 0) {
      context.fillStyle = css(theme.background)
      context.strokeStyle = theme.hollow
      context.lineWidth = 1.25
      for (const [lit, group] of grouped(hollow, (dot) => String(level(dot.lit)))) {
        context.beginPath()
        for (const dot of group) trace(dot, -0.6)
        context.globalAlpha = 1
        context.fill()
        context.globalAlpha = DIMMED + (1 - DIMMED) * Number(lit)
        context.stroke()
      }
      context.globalAlpha = 1
    }
    for (const dot of shown) {
      const picture = dot.isSoul ? pictures.get(dot.folder)?.canvas : undefined
      if (!picture) continue
      const { x, y } = toScreen(view, dot)
      const radius = dot.radius * (1 - (1 - dot.grown) ** 3)
      if (dot.lit < 1) {
        context.fillStyle = css(theme.background)
        context.beginPath()
        trace(dot, 0)
        context.fill()
        context.globalAlpha = DIMMED + (1 - DIMMED) * dot.lit
      }
      context.drawImage(picture, x - radius, y - radius, radius * 2, radius * 2)
      context.globalAlpha = 1
    }
    for (const id of new Set([selected, focused])) {
      const dot = id === null ? undefined : byId.get(id)
      if (!dot) continue
      context.strokeStyle = theme.signal
      context.lineWidth = id === focused ? 2 : 1.25
      context.beginPath()
      trace(dot, 3.5)
      context.stroke()
    }
  }

  const drawLabels = () => {
    if (!context) return
    context.font = `${FONT_PX * settings.textSize}px ${family}`
    context.textAlign = 'center'
    context.textBaseline = 'top'
    context.lineJoin = 'round'
    context.lineWidth = 3
    context.strokeStyle = css(theme.background)
    const centre = active()
    for (const dot of dots) {
      const alpha = dot.shown * (0.12 + 0.88 * dot.lit)
      if (alpha < 0.03 || !isOnScreen(dot, 120)) continue
      const { x, y } = toScreen(view, dot)
      const top = dot.isAbove ? y - dot.radius - 4 - FONT_PX * settings.textSize : y + dot.radius + 4
      context.globalAlpha = alpha
      context.strokeText(dot.text, x, top)
      context.fillStyle = dot.id === centre || dot.id === selected ? css(theme.foreground) : theme.text
      context.fillText(dot.text, x, top)
    }
    context.globalAlpha = 1
  }

  const draw = () => {
    if (!context) return
    context.setTransform(ratio, 0, 0, ratio, 0, 0)
    context.clearRect(0, 0, size.width, size.height)
    drawLines()
    drawDots()
    drawLabels()
  }

  function run(now: number) {
    frame = 0
    const elapsed = clamp(now - last, 1, 50)
    last = now
    if (isLaying) {
      // Ticks follow the clock, so a 120 Hz screen does not run the layout twice as fast.
      owedMs = Math.min(owedMs + elapsed, TICK_MS * 2)
      while (owedMs >= TICK_MS - 1) {
        owedMs -= TICK_MS
        simulation.tick()
      }
      if (now - labelsAt > 160) areLabelsStale = true
      if (simulation.alpha() < SETTLED && simulation.alphaTarget() === 0) finishLayout()
    }
    const isMoving = move(now, elapsed)
    if (areSizesStale) updateSizes()
    if (areLabelsStale) updateLabels(now)
    const isAnimating = animate(elapsed)
    draw()
    if (isLaying || isMoving || isAnimating || areLabelsStale) request()
  }

  // Changing a canvas's size clears it, so it is drawn again before the browser paints.
  const resize = () => {
    const bounds = canvas.getBoundingClientRect()
    if (bounds.width === 0 || bounds.height === 0) return
    const previous = size
    size = { width: bounds.width, height: bounds.height }
    ratio = window.devicePixelRatio || 1
    canvas.width = Math.round(size.width * ratio)
    canvas.height = Math.round(size.height * ratio)
    if (previous.width > 0) {
      setView({
        ...view,
        x: view.x + (size.width - previous.width) / 2,
        y: view.y + (size.height - previous.height) / 2
      })
    } else if (!isPlaced && !isQuiet && dots.length > 0) {
      view = fitted()
      isPlaced = true
      areSizesStale = true
    }
    if (isQuiet) return
    if (areSizesStale) updateSizes()
    draw()
    // Opening a note narrows the graph and can push that note's own dot out of sight.
    if (performance.now() - selectedAt < 600) reveal(selected)
    request()
  }

  const observer = new ResizeObserver(resize)
  observer.observe(canvas)

  let stopDensity = () => {}
  const watchDensity = () => {
    const query = window.matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`)
    const handleChange = () => {
      resize()
      stopDensity()
      watchDensity()
    }
    query.addEventListener('change', handleChange)
    stopDensity = () => query.removeEventListener('change', handleChange)
  }
  watchDensity()

  const setHovered = (id: string | null) => {
    canvas.style.cursor = id === null ? '' : 'pointer'
    if (hovered === id) return
    hovered = id
    isLightStale = true
    areLabelsStale = true
    options.onHover(id)
    request()
  }

  const pointOf = (event: { clientX: number; clientY: number }): Point => {
    const bounds = canvas.getBoundingClientRect()
    return { x: event.clientX - bounds.left, y: event.clientY - bounds.top }
  }

  const dotAt = (point: Point) => hitTest(dots, view, point, HIT_SLOP)

  type Press = {
    id: number
    start: Point
    last: Point
    at: number
    dot: Dot | null
    moved: boolean
    vx: number
    vy: number
  }
  let press: Press | null = null

  const handleDown = (event: PointerEvent) => {
    if (event.button !== 0 || event.ctrlKey) return
    const point = pointOf(event)
    motion = null
    follows = false
    canvas.setPointerCapture(event.pointerId)
    press = {
      id: event.pointerId,
      start: point,
      last: point,
      at: event.timeStamp,
      dot: dotAt(point),
      moved: false,
      vx: 0,
      vy: 0
    }
  }

  const handleMove = (event: PointerEvent) => {
    const point = pointOf(event)
    if (!press) {
      setHovered(dotAt(point)?.id ?? null)
      return
    }
    if (event.pointerId !== press.id) return
    if (!press.moved) {
      if (Math.hypot(point.x - press.start.x, point.y - press.start.y) < DRAG_SLOP) return
      press.moved = true
      canvas.style.cursor = 'grabbing'
      if (press.dot && !isQuiet) {
        if (isPinned) finishLayout()
        simulation.alphaTarget(0.22)
        layOutLive()
      }
    }
    if (press.dot) {
      const world = toWorld(view, point)
      press.dot.fx = world.x
      press.dot.fy = world.y
    } else {
      const elapsed = Math.max(1, event.timeStamp - press.at)
      const [dx, dy] = [point.x - press.last.x, point.y - press.last.y]
      press.vx = press.vx * 0.6 + (dx / elapsed) * 0.4
      press.vy = press.vy * 0.6 + (dy / elapsed) * 0.4
      setView({ ...view, x: view.x + dx, y: view.y + dy })
    }
    press.last = point
    press.at = event.timeStamp
    request()
  }

  // Dragging answers the hand, so it runs live even with reduced motion.
  const layOutLive = () => {
    isMoved = true
    isLaying = true
    if (simulation.alpha() < 0.22) simulation.alpha(0.22)
    request()
  }

  const release = (event: PointerEvent, isClick: boolean) => {
    if (!press || event.pointerId !== press.id) return
    const { dot, moved, vx, vy, at } = press
    press = null
    canvas.style.cursor = dot ? 'pointer' : ''
    if (dot && moved) {
      dot.fx = null
      dot.fy = null
      simulation.alphaTarget(0)
      request()
      return
    }
    if (moved) {
      if (!prefersReducedMotion() && event.timeStamp - at < 40 && Math.hypot(vx, vy) > 0.15) {
        motion = { kind: 'glide', vx, vy }
        request()
      }
      return
    }
    if (!isClick) return
    if (dot) options.onOpen(dot.id)
    else options.onBackground()
  }

  const handleUp = (event: PointerEvent) => release(event, true)
  const handleCancel = (event: PointerEvent) => release(event, false)

  const handleLeave = () => {
    if (!press) setHovered(null)
  }

  const zoomBy = (point: Point, factor: number) => {
    follows = false
    const from = motion?.kind === 'zoom' ? motion.zoom : view.zoom
    motion = { kind: 'zoom', at: point, zoom: zoomAt(view, point, from * factor).zoom }
    request()
  }

  const handleWheel = (event: WheelEvent) => {
    if (options.isSmall && !event.ctrlKey && !event.metaKey) return
    event.preventDefault()
    const unit =
      event.deltaMode === WheelEvent.DOM_DELTA_LINE ? 16 : event.deltaMode === WheelEvent.DOM_DELTA_PAGE ? 400 : 1
    const delta = clamp(event.deltaY * unit, -240, 240)
    zoomBy(pointOf(event), Math.exp(-delta * (event.ctrlKey ? 0.012 : 0.0024)))
  }

  // WebKit reports a trackpad pinch as gesture events, not as a wheel with ctrlKey.
  let pinched = 1
  const handleGesture = (event: Event) => {
    if (!isPinch(event)) return
    event.preventDefault()
    if (event.type === 'gesturestart') pinched = 1
    const factor = event.scale / pinched
    pinched = event.scale
    zoomBy(pointOf(event), factor)
  }

  const fit = () => {
    if (size.width === 0 || dots.length === 0) return
    follows = false
    motion = { kind: 'travel', from: view, to: fitted(), started: performance.now() }
    request()
  }

  const handleDoubleClick = (event: MouseEvent) => {
    if (!dotAt(pointOf(event))) fit()
  }

  const handleVisibility = () => {
    if (document.hidden) {
      cancelAnimationFrame(frame)
      frame = 0
      return
    }
    last = performance.now()
    request()
  }

  canvas.addEventListener('pointerdown', handleDown)
  canvas.addEventListener('pointermove', handleMove)
  canvas.addEventListener('pointerup', handleUp)
  canvas.addEventListener('pointercancel', handleCancel)
  canvas.addEventListener('pointerleave', handleLeave)
  canvas.addEventListener('wheel', handleWheel, { passive: false })
  canvas.addEventListener('gesturestart', handleGesture)
  canvas.addEventListener('gesturechange', handleGesture)
  canvas.addEventListener('dblclick', handleDoubleClick)
  document.addEventListener('visibilitychange', handleVisibility)

  const place = (unplaced: ReadonlyArray<Dot>, graph: VisibleGraph) => {
    const waiting = new Set(unplaced)
    const starts = startPositions(graph.nodes, settings.length)
    if (unplaced.length === dots.length) {
      for (const dot of unplaced) Object.assign(dot, starts.get(dot.id))
      return
    }
    unplaced.forEach((dot, index) => {
      const known = [...(neighbours.get(dot.id) ?? [])]
        .map((id) => byId.get(id))
        .filter((other): other is Dot => other !== undefined && !waiting.has(other))
      const mates =
        known.length > 0 ? known : dots.filter((other) => other.folder === dot.folder && !waiting.has(other))
      const from = mates.length > 0 ? mates : dots.filter((other) => !waiting.has(other))
      const angle = index * 2.4 + 0.7
      const mean = (axis: 'x' | 'y') => from.reduce((sum, other) => sum + other[axis], 0) / Math.max(1, from.length)
      dot.x = mean('x') + Math.cos(angle) * settings.length * 0.7
      dot.y = mean('y') + Math.sin(angle) * settings.length * 0.7
      waiting.delete(dot)
    })
  }

  const setGraph = (graph: VisibleGraph, remembered: GraphPositions, relayout: boolean) => {
    const next = JSON.stringify([
      graph.nodes.map((node) => [node.id, node.title, node.folder, node.weight]),
      graph.edges.map((edge) => [edge.from, edge.to, edge.kind])
    ])
    if (next === signature) return
    const isFirst = signature === null
    signature = next
    if (press?.dot) {
      press = null
      simulation.alphaTarget(0)
    }
    const unplaced: Array<Dot> = []
    dots = graph.nodes.map((node) => {
      const known = byId.get(node.id)
      if (known) return Object.assign(known, node, { fx: null, fy: null })
      const at = remembered[node.id]
      const dot: Dot = {
        ...node,
        x: at?.[0] ?? 0,
        y: at?.[1] ?? 0,
        radius: 0,
        text: '',
        textWidth: 0,
        isAbove: false,
        grown: isFirst ? 1 : 0,
        lit: 1,
        shown: 0,
        shownTarget: 0
      }
      if (!at) unplaced.push(dot)
      return dot
    })
    byId = new Map(dots.map((dot) => [dot.id, dot]))
    neighbours = neighboursOf(graph.edges)
    const old = new Map(lines.map((line) => [`${line.source.id}\n${line.target.id}`, line]))
    lines = graph.edges.flatMap((edge) => {
      const [source, target] = [byId.get(edge.from), byId.get(edge.to)]
      if (!source || !target) return []
      const known = old.get(`${edge.from}\n${edge.to}`)
      return [{ source, target, kind: edge.kind, lit: known?.lit ?? 1, glow: known?.glow ?? 0 }]
    })
    if (hovered !== null && !byId.has(hovered)) setHovered(null)
    if (focused !== null && !byId.has(focused)) focused = null
    if (unplaced.length > 0) place(unplaced, graph)
    simulation.nodes(dots)
    links.links(lines)
    applyForces()
    measure()
    areSizesStale = true
    isLightStale = true
    const isNew = unplaced.length > dots.length * 0.4
    isPinned = false
    if (options.isSmall) isPlaced = false
    if (isNew) {
      if (!isPlaced && size.width > 0) {
        view = fitted()
        isPlaced = true
      }
      follows = !options.isSmall
      layOut(1)
    } else if (unplaced.length > 0) {
      // Everything already placed is held still while the new dots find room.
      const waiting = new Set(unplaced)
      for (const dot of dots) {
        if (waiting.has(dot)) continue
        dot.fx = dot.x
        dot.fy = dot.y
      }
      isPinned = true
      layOut(0.5)
    } else if (relayout && !isFirst) {
      layOut(0.3)
    }
    if (!isPlaced && !isQuiet && size.width > 0 && dots.length > 0) {
      view = fitted()
      isPlaced = true
    }
    request()
  }

  const setSettings = (next: GraphSettings) => {
    const previous = settings
    settings = next
    if (previous.textSize !== next.textSize) measure()
    if (previous.dotSize !== next.dotSize) areSizesStale = true
    const areForcesNew = (['centre', 'push', 'pull', 'length'] as const).some((key) => previous[key] !== next[key])
    if (areForcesNew && dots.length > 0) {
      applyForces()
      if (isPinned) finishLayout()
      layOut(Math.max(simulation.alpha(), 0.5))
    }
    areLabelsStale = true
    request()
  }

  // One avatar changes at a time while images load, so the others keep their picture.
  const paintPictures = () => {
    const before = pictures
    pictures = new Map(
      [...avatars].map(([folder, avatar]) => {
        const look = avatar instanceof HTMLImageElement ? '' : avatar.outerHTML
        const known = before.get(folder)
        if (known?.avatar === avatar && known.look === look) return [folder, known]
        const ring = theme.folders.get(folder) ?? theme.foreground
        const inks = {
          background: css(theme.background),
          ring: css(ring),
          tint: css(blend(theme.background, ring, 0.16)),
          family
        }
        return [folder, { avatar, look, canvas: paintPicture(avatar, inks, request) }]
      })
    )
    request()
  }

  const readColors = () => {
    theme = readTheme(canvas.parentElement ?? document.body, colors)
    family = getComputedStyle(canvas).fontFamily
    pictures = new Map()
    paintPictures()
    options.onSwatches(new Map([...theme.folders].map(([folder, color]) => [folder, css(color)])))
    measure()
    request()
  }

  // Moves only as far as it takes to bring the dot and its title on screen.
  const reveal = (id: string | null) => {
    const dot = id === null ? undefined : byId.get(id)
    if (dot && size.width > 0) {
      const margin = { x: Math.min(96, size.width / 3), y: Math.min(56, size.height / 3) }
      const { x, y } = toScreen(view, dot)
      const to = {
        ...view,
        x: view.x + clamp(x, margin.x, size.width - margin.x) - x,
        y: view.y + clamp(y, margin.y, size.height - margin.y) - y
      }
      if (to.x !== view.x || to.y !== view.y) {
        follows = false
        motion = { kind: 'travel', from: view, to, started: performance.now() }
      }
    }
    request()
  }

  const focus = (id: string | null) => {
    focused = id
    isLightStale = true
    areLabelsStale = true
    reveal(id)
  }

  return {
    setGraph,
    setSettings,
    readColors,
    setColors: (next: ReadonlyMap<FolderId, GraphColor>) => {
      colors = next
      readColors()
    },
    setAvatars: (next: ReadonlyMap<FolderId, Element>) => {
      avatars = next
      paintPictures()
    },
    setMarks: (marks: { selected: string | null; matches: ReadonlySet<string> | null }) => {
      const isOther = marks.selected !== selected
      selected = marks.selected
      matches = marks.matches
      isLightStale = true
      areLabelsStale = true
      if (isOther && isPlaced && !options.isSmall) {
        selectedAt = performance.now()
        reveal(selected)
      }
      request()
    },
    fit,
    zoom: (factor: number) => zoomBy({ x: size.width / 2, y: size.height / 2 }, factor),
    focus,
    focusFirst: () => {
      const start =
        (selected === null ? undefined : byId.get(selected)) ?? [...dots].sort((a, b) => b.weight - a.weight)[0]
      focus(start?.id ?? null)
      return start?.id ?? null
    },
    step: (x: -1 | 0 | 1, y: -1 | 0 | 1) => {
      const from = focused === null ? undefined : byId.get(focused)
      if (!from) return null
      const next = stepTo(dots, neighbours.get(from.id) ?? new Set(), from, { x, y })
      if (next) focus(next.id)
      return next?.id ?? null
    },
    idAt: (event: MouseEvent) => dotAt(pointOf(event))?.id ?? null,
    // Null while nothing worth coming back to is on screen.
    view: () => (isPlaced && !isUnsettled() ? view : null),
    destroy: () => {
      isDestroyed = true
      clearTimeout(quietTimer)
      cancelAnimationFrame(frame)
      simulation.stop()
      observer.disconnect()
      stopDensity()
      if (!isUnsettled()) savePositions()
      if (isQuiet) options.onBusy(false)
      canvas.removeEventListener('pointerdown', handleDown)
      canvas.removeEventListener('pointermove', handleMove)
      canvas.removeEventListener('pointerup', handleUp)
      canvas.removeEventListener('pointercancel', handleCancel)
      canvas.removeEventListener('pointerleave', handleLeave)
      canvas.removeEventListener('wheel', handleWheel)
      canvas.removeEventListener('gesturestart', handleGesture)
      canvas.removeEventListener('gesturechange', handleGesture)
      canvas.removeEventListener('dblclick', handleDoubleClick)
      document.removeEventListener('visibilitychange', handleVisibility)
    }
  }
}
