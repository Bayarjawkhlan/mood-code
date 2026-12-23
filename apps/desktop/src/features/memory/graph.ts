import { PROJECT_COLORS } from '@/features/workspace/constants'
import type { MemoryGraph, MemoryNote } from '@/lib/ipc'
import { GRAPH_DEFAULTS, GRAPH_RANGES } from './constants'
import { soulFolder } from './tree'
import type {
  Box,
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

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

export const parseGraphSettings = (raw: unknown): GraphSettings => {
  if (!isRecord(raw)) return GRAPH_DEFAULTS
  const flag = (key: 'tags' | 'related' | 'indexes' | 'orphans' | 'missing') => {
    const value = raw[key]
    return typeof value === 'boolean' ? value : GRAPH_DEFAULTS[key]
  }
  const number = (key: keyof typeof GRAPH_RANGES) => {
    const value = raw[key]
    const { min, max } = GRAPH_RANGES[key]
    return typeof value === 'number' && Number.isFinite(value)
      ? Math.min(max, Math.max(min, value))
      : GRAPH_DEFAULTS[key]
  }
  return {
    search: typeof raw.search === 'string' ? raw.search : GRAPH_DEFAULTS.search,
    hiddenFolders: Array.isArray(raw.hiddenFolders)
      ? raw.hiddenFolders.filter((folder): folder is string => typeof folder === 'string')
      : GRAPH_DEFAULTS.hiddenFolders,
    tags: flag('tags'),
    related: flag('related'),
    indexes: flag('indexes'),
    orphans: flag('orphans'),
    missing: flag('missing'),
    textSize: number('textSize'),
    dotSize: number('dotSize'),
    lineSize: number('lineSize'),
    centre: number('centre'),
    push: number('push'),
    pull: number('pull'),
    length: number('length')
  }
}

export const parseGraphPositions = (raw: unknown): GraphPositions => {
  if (!isRecord(raw)) return {}
  return Object.fromEntries(
    Object.entries(raw).flatMap(([path, value]) => {
      if (!Array.isArray(value)) return []
      const [x, y] = value as Array<unknown>
      return typeof x === 'number' && typeof y === 'number' && Number.isFinite(x) && Number.isFinite(y)
        ? [[path, [x, y]] as const]
        : []
    })
  )
}

export const matchingPaths = (
  graph: MemoryGraph,
  notes: ReadonlyArray<MemoryNote>,
  query: string
): Set<string> | null => {
  const needle = query.trim().toLowerCase()
  if (needle === '') return null
  const bodies = new Map(notes.map((note) => [note.path, note.body]))
  const tag = needle.startsWith('#') ? needle.slice(1) : null
  return new Set(
    graph.notes
      .filter((note) =>
        tag
          ? note.tags.some((candidate) => candidate.startsWith(tag))
          : `${note.title}\n${note.label}\n${note.path}\n${bodies.get(note.path) ?? ''}`.toLowerCase().includes(needle)
      )
      .map((note) => note.path)
  )
}

const RELATED_WEIGHT = 0.35

const tagId = (tag: string) => `#${tag}`

export type SoulLink = { from: string; to: string }

// A bot's soul names no project; which ones it works in is in the bot's settings.
export const botSoulLinks = (
  bots: ReadonlyArray<{ handle: string; projects: ReadonlyArray<{ id: string }> }>,
  projects: Readonly<Record<FolderId, { id: string }>>
): Array<SoulLink> => {
  const folders = new Map(Object.entries(projects).map(([folder, { id }]) => [id, folder]))
  return bots.flatMap((bot) =>
    bot.projects.flatMap(({ id }) => {
      const folder = folders.get(id)
      return folder === undefined ? [] : [{ from: `bots/${bot.handle}/SOUL`, to: `${folder}/SOUL` }]
    })
  )
}

const pairKey = (from: string, to: string) => (from < to ? `${from}\n${to}` : `${to}\n${from}`)

export const visibleGraph = (
  graph: MemoryGraph,
  settings: GraphSettings,
  matches: ReadonlySet<string> | null,
  soulLinks: ReadonlyArray<SoulLink> = []
): VisibleGraph => {
  const hidden = new Set(settings.hiddenFolders)
  const nodes = new Map<string, GraphNode>()
  for (const note of graph.notes) {
    if ((note.isIndex && !settings.indexes) || hidden.has(note.folder) || (matches && !matches.has(note.path))) continue
    nodes.set(note.path, {
      id: note.path,
      kind: 'note',
      title: note.title,
      label: note.label,
      folder: note.folder,
      updatedAt: note.updatedAt,
      weight: 0,
      ...(soulFolder(note.path) !== null && { isSoul: true })
    })
  }
  const edges: Array<GraphEdge> = []
  if (settings.missing) {
    const missing = new Set(graph.missing)
    for (const line of graph.lines) {
      if (!missing.has(line.to) || !nodes.has(line.from)) continue
      const title = line.to.split('/').at(-1) ?? line.to
      nodes.set(line.to, { id: line.to, kind: 'missing', title, label: line.to, folder: '', updatedAt: 0, weight: 0 })
    }
  }
  for (const line of graph.lines) {
    if ((line.kind === 'related' && !settings.related) || !nodes.has(line.from) || !nodes.has(line.to)) continue
    edges.push({ from: line.from, to: line.to, kind: line.kind })
  }
  const linked = new Set(edges.flatMap((edge) => (edge.kind === 'link' ? [pairKey(edge.from, edge.to)] : [])))
  for (const { from, to } of soulLinks) {
    if (nodes.has(from) && nodes.has(to) && !linked.has(pairKey(from, to))) edges.push({ from, to, kind: 'link' })
  }
  if (settings.tags) {
    for (const note of graph.notes) {
      if (!nodes.has(note.path)) continue
      for (const tag of note.tags) {
        const id = tagId(tag)
        if (!nodes.has(id)) {
          nodes.set(id, { id, kind: 'tag', title: id, label: id, folder: '', updatedAt: 0, weight: 0 })
        }
        edges.push({ from: note.path, to: id, kind: 'link' })
      }
    }
  }
  for (const edge of edges) {
    const weight = edge.kind === 'link' ? 1 : RELATED_WEIGHT
    for (const id of [edge.from, edge.to]) {
      const node = nodes.get(id)
      if (node) node.weight += weight
    }
  }
  const shown = [...nodes.values()].filter((node) => settings.orphans || node.weight > 0 || node.isSoul)
  const indexes = new Set(graph.notes.flatMap((note) => (note.isIndex ? [note.path] : [])))
  const joined = new Set(edges.map((edge) => pairKey(edge.from, edge.to)))
  for (const node of shown) {
    const soul = `${node.folder}/SOUL`
    if (node.kind !== 'note' || node.isSoul || indexes.has(node.id) || !nodes.get(soul)?.isSoul) continue
    if (!joined.has(pairKey(node.id, soul))) edges.push({ from: node.id, to: soul, kind: 'part' })
  }
  return { nodes: shown, edges }
}

export const neighboursOf = (edges: ReadonlyArray<GraphEdge>) => {
  const neighbours = new Map<string, Set<string>>()
  const add = (from: string, to: string) => {
    const known = neighbours.get(from)
    if (known) known.add(to)
    else neighbours.set(from, new Set([to]))
  }
  for (const { from, to } of edges) {
    add(from, to)
    add(to, from)
  }
  return neighbours
}

export const around = (graph: VisibleGraph, id: string, steps: number): VisibleGraph => {
  // Past a soul lie all notes of its project, so only the note in the middle leads there and back.
  const neighbours = neighboursOf(
    graph.edges.filter((line) => line.kind !== 'part' || line.from === id || line.to === id)
  )
  const reached = new Set([id])
  let edge = [id]
  for (let step = 0; step < steps; step += 1) {
    const next: Array<string> = []
    for (const from of edge) {
      for (const to of neighbours.get(from) ?? []) {
        if (reached.has(to)) continue
        reached.add(to)
        next.push(to)
      }
    }
    edge = next
  }
  return {
    nodes: graph.nodes.filter((node) => reached.has(node.id)),
    edges: graph.edges.filter((line) => reached.has(line.from) && reached.has(line.to))
  }
}

const FOLDER_TOKENS: Partial<Record<FolderId, string>> = {
  me: '--foreground',
  notes: '--muted-foreground',
  '': '--fg2'
}

// A project keeps its own colour; one already taken, or a folder with no project, gets the next free colour.
export const folderColors = (
  folders: ReadonlyArray<FolderId>,
  projectColors: Readonly<Record<FolderId, (typeof PROJECT_COLORS)[number]['id'] | undefined>>
): Map<FolderId, GraphColor> => {
  const colors = new Map<FolderId, GraphColor>()
  const taken = new Set<string>()
  const waiting: Array<FolderId> = []
  for (const folder of [...new Set(folders)].sort()) {
    const token = FOLDER_TOKENS[folder]
    const own = PROJECT_COLORS.find((color) => color.id === projectColors[folder])
    if (token) colors.set(folder, { token })
    else if (own && !taken.has(own.id)) {
      taken.add(own.id)
      colors.set(folder, { light: own.light, dark: own.dark })
    } else waiting.push(folder)
  }
  const free = PROJECT_COLORS.filter((color) => !taken.has(color.id))
  const pool = free.length > 0 ? free : PROJECT_COLORS
  waiting.forEach((folder, index) => {
    // Steps of 5 keep neighbours in the hue-ordered list apart; 5 and any pool length that is not its multiple cycle.
    const step = pool.length % 5 === 0 ? 3 : 5
    const color = pool[(index * step) % pool.length] ?? PROJECT_COLORS[0]
    colors.set(folder, { light: color.light, dark: color.dark })
  })
  return colors
}

const luminance = ([red, green, blue]: Rgb) => {
  const linear = (value: number) => {
    const share = value / 255
    return share <= 0.04045 ? share / 12.92 : ((share + 0.055) / 1.055) ** 2.4
  }
  return 0.2126 * linear(red) + 0.7152 * linear(green) + 0.0722 * linear(blue)
}

export const isDark = (color: Rgb) => luminance(color) < 0.18

export const contrast = (a: Rgb, b: Rgb) => {
  const [low = 0, high = 0] = [luminance(a), luminance(b)].sort((x, y) => x - y)
  return (high + 0.05) / (low + 0.05)
}

const mix = (from: Rgb, to: Rgb, share: number): Rgb => [
  Math.round(from[0] + (to[0] - from[0]) * share),
  Math.round(from[1] + (to[1] - from[1]) * share),
  Math.round(from[2] + (to[2] - from[2]) * share)
]

export const readableOn = (color: Rgb, background: Rgb, atLeast: number): Rgb => {
  const end: Rgb = isDark(background) ? [255, 255, 255] : [0, 0, 0]
  for (let share = 0; share < 1; share += 0.05) {
    const lifted = mix(color, end, share)
    if (contrast(lifted, background) >= atLeast) return lifted
  }
  return end
}

const MIN_ZOOM = 0.05
const MAX_ZOOM = 8

export const toScreen = (view: GraphView, point: Point): Point => ({
  x: point.x * view.zoom + view.x,
  y: point.y * view.zoom + view.y
})

export const toWorld = (view: GraphView, point: Point): Point => ({
  x: (point.x - view.x) / view.zoom,
  y: (point.y - view.y) / view.zoom
})

export const zoomAt = (view: GraphView, point: Point, zoom: number): GraphView => {
  const next = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom))
  const world = toWorld(view, point)
  return { x: point.x - world.x * next, y: point.y - world.y * next, zoom: next }
}

export const fitView = (
  points: ReadonlyArray<Point>,
  size: { width: number; height: number },
  padding: number,
  maxZoom: number
): GraphView => {
  if (points.length === 0) return { x: size.width / 2, y: size.height / 2, zoom: 1 }
  let [left, top, right, bottom] = [Infinity, Infinity, -Infinity, -Infinity]
  for (const { x, y } of points) {
    left = Math.min(left, x)
    right = Math.max(right, x)
    top = Math.min(top, y)
    bottom = Math.max(bottom, y)
  }
  const zoom = Math.max(
    MIN_ZOOM,
    Math.min(
      maxZoom,
      Math.max(1, size.width - padding * 2) / Math.max(1, right - left),
      Math.max(1, size.height - padding * 2) / Math.max(1, bottom - top)
    )
  )
  return {
    x: size.width / 2 - ((left + right) / 2) * zoom,
    y: size.height / 2 - ((top + bottom) / 2) * zoom,
    zoom
  }
}

// Dots grow slower than the zoom, so they stay visible far out and never become blobs close up.
export const dotRadius = (weight: number, dotSize: number, zoom: number) =>
  dotSize * Math.min(14, 3.6 + 1.7 * Math.sqrt(weight)) * Math.min(2.4, Math.max(0.34, zoom ** 0.55))

// Larger than the busiest note's dot, and never so small that its picture is a speck.
export const soulRadius = (dotSize: number, zoom: number) => dotSize * 17 * Math.min(2.4, Math.max(0.42, zoom ** 0.55))

export const hitTest = <T extends Point & { radius: number }>(
  dots: ReadonlyArray<T>,
  view: GraphView,
  point: Point,
  slop: number
): T | null => {
  let best: T | null = null
  let nearest = Infinity
  for (const dot of dots) {
    const { x, y } = toScreen(view, dot)
    const gap = Math.hypot(point.x - x, point.y - y) - dot.radius
    if (gap <= slop && gap < nearest) {
      best = dot
      nearest = gap
    }
  }
  return best
}

export const labelOpacity = (zoom: number, weight: number) => {
  const reach = Math.log2(zoom) + 1.1 + Math.min(1.6, weight * 0.16)
  return Math.min(1, Math.max(0, reach / 0.7))
}

const LABEL_CELL = 80

// Boxes are in zoomed but not panned coordinates, so panning never changes which titles show.
export const chooseLabels = (
  boxes: ReadonlyArray<LabelBox>,
  dots: ReadonlyArray<Box & { isNote?: boolean }> = []
): Map<string, 'below' | 'above'> => {
  const chosen = new Map<string, 'below' | 'above'>()
  const cells = new Map<string, Array<Box & { isNote?: boolean }>>()
  const cellsOf = (box: Box) => {
    const keys: Array<string> = []
    for (let x = Math.floor(box.left / LABEL_CELL); x <= Math.floor((box.left + box.width) / LABEL_CELL); x += 1) {
      for (let y = Math.floor(box.top / LABEL_CELL); y <= Math.floor((box.top + box.height) / LABEL_CELL); y += 1) {
        keys.push(`${x}:${y}`)
      }
    }
    return keys
  }
  const overlaps = (a: Box, b: Box) =>
    a.left < b.left + b.width && b.left < a.left + a.width && a.top < b.top + b.height && b.top < a.top + a.height
  const occupy = (box: Box & { isNote?: boolean }, keys: ReadonlyArray<string>) => {
    for (const key of keys) {
      const cell = cells.get(key)
      if (cell) cell.push(box)
      else cells.set(key, [box])
    }
  }
  for (const dot of dots) occupy(dot, cellsOf(dot))
  const ordered = [...boxes].sort(
    (a, b) => Number(b.always) - Number(a.always) || b.priority - a.priority || (a.id < b.id ? -1 : 1)
  )
  const isFree = (box: LabelBox) =>
    !cellsOf(box).some((key) =>
      cells.get(key)?.some((other) => !(box.isOverNotes && other.isNote) && overlaps(box, other))
    )
  for (const box of ordered) {
    const above = { ...box, top: box.topAbove }
    const place = isFree(box) ? 'below' : isFree(above) ? 'above' : box.always ? 'below' : null
    if (place === null) continue
    const taken = place === 'below' ? box : above
    chosen.set(box.id, place)
    occupy(taken, cellsOf(taken))
  }
  return chosen
}

type Step = { x: -1 | 0 | 1; y: -1 | 0 | 1 }

const nearestTowards = <T extends Point>(from: Point, candidates: ReadonlyArray<T>, step: Step, narrowest: number) => {
  let best: T | null = null
  let lowest = Infinity
  for (const candidate of candidates) {
    const [dx, dy] = [candidate.x - from.x, candidate.y - from.y]
    const distance = Math.hypot(dx, dy)
    if (distance === 0) continue
    const facing = (dx * step.x + dy * step.y) / distance
    if (facing < narrowest) continue
    const cost = distance * (2 - facing)
    if (cost < lowest) {
      best = candidate
      lowest = cost
    }
  }
  return best
}

// A neighbour in that direction, else the nearest dot there, so no part of the graph is out of the keyboard's reach.
export const stepTo = <T extends Point & { id: string }>(
  dots: ReadonlyArray<T>,
  neighbours: ReadonlySet<string>,
  from: T,
  step: Step
): T | null =>
  nearestTowards(
    from,
    dots.filter((dot) => neighbours.has(dot.id)),
    step,
    0.38
  ) ??
  nearestTowards(
    from,
    dots.filter((dot) => dot.id !== from.id),
    step,
    0.5
  )

const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5))

// Notes start beside their folder's, so the layout has less to untangle and a folder tends to stay together.
export const startPositions = (nodes: ReadonlyArray<GraphNode>, length: number): Map<string, Point> => {
  const folders = [...new Set(nodes.map((node) => node.folder))]
  const ring = folders.length > 1 ? length * 0.6 * Math.sqrt(nodes.length) : 0
  const counts = new Map<FolderId, number>()
  return new Map(
    nodes.map((node) => {
      const count = counts.get(node.folder) ?? 0
      counts.set(node.folder, count + 1)
      const side = (folders.indexOf(node.folder) / folders.length) * Math.PI * 2
      const distance = length * 0.45 * Math.sqrt(count + 0.5)
      const angle = count * GOLDEN_ANGLE
      return [
        node.id,
        {
          x: Math.cos(side) * ring + Math.cos(angle) * distance,
          y: Math.sin(side) * ring + Math.sin(angle) * distance
        }
      ]
    })
  )
}
