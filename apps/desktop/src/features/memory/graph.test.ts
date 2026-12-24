import { describe, expect, it } from 'vitest'
import type { MemoryGraph, MemoryGraphNote } from '@/lib/ipc'
import { GRAPH_DEFAULTS, GRAPH_RANGES } from './constants'
import {
  around,
  botSoulLinks,
  chooseLabels,
  contrast,
  dotRadius,
  fitView,
  folderColors,
  hitTest,
  labelOpacity,
  matchingPaths,
  neighboursOf,
  parseGraphPositions,
  parseGraphSettings,
  readableOn,
  soulRadius,
  startPositions,
  stepTo,
  toScreen,
  toWorld,
  visibleGraph,
  zoomAt
} from './graph'
import type { GraphSettings, LabelBox, VisibleGraph } from './types'

const note = (path: string, patch: Partial<MemoryGraphNote> = {}): MemoryGraphNote => ({
  path,
  title: path.split('/').at(-1) ?? path,
  label: `${path} label`,
  folder: path.split('/')[0] ?? '',
  tags: [],
  updatedAt: 1,
  isIndex: false,
  isYours: false,
  ...patch
})

const graph: MemoryGraph = {
  notes: [
    note('me/a', { tags: ['style'] }),
    note('me/b', { tags: ['style'] }),
    note('app/c'),
    note('app/d'),
    note('app/alone'),
    note('me/index', { isIndex: true })
  ],
  lines: [
    { from: 'me/a', to: 'me/b', kind: 'link' },
    { from: 'me/b', to: 'app/c', kind: 'related', reason: { type: 'tags', tags: ['x'] } },
    { from: 'app/c', to: 'app/d', kind: 'link' },
    { from: 'app/d', to: 'gone', kind: 'link' },
    { from: 'me/index', to: 'me/a', kind: 'link' }
  ],
  missing: ['gone']
}

const show = (patch: Partial<GraphSettings> = {}, matches: Set<string> | null = null) =>
  visibleGraph(graph, { ...GRAPH_DEFAULTS, ...patch }, matches)

const ids = (shown: VisibleGraph) => shown.nodes.map((node) => node.id)

describe('visibleGraph', () => {
  it('leaves out index files and missing notes unless asked for', () => {
    expect(ids(show())).toEqual(['me/a', 'me/b', 'app/c', 'app/d', 'app/alone'])
    expect(show().edges).toHaveLength(3)
    expect(ids(show({ indexes: true }))).toContain('me/index')
    const missing = show({ missing: true })
    expect(missing.nodes.find((node) => node.id === 'gone')?.kind).toBe('missing')
    expect(missing.edges).toHaveLength(4)
  })

  it('hides folders, related lines, lone notes and notes the search leaves out', () => {
    expect(ids(show({ hiddenFolders: ['app'] }))).toEqual(['me/a', 'me/b'])
    expect(show({ related: false }).edges.every((edge) => edge.kind === 'link')).toBe(true)
    expect(ids(show({ orphans: false }))).not.toContain('app/alone')
    expect(ids(show({ hiddenFolders: ['app'], missing: true }))).not.toContain('gone')
    expect(show({}, new Set(['me/a', 'app/d'])).edges).toEqual([])
  })

  it('adds a dot per tag and weighs links above related notes', () => {
    const tagged = show({ tags: true })
    expect(tagged.nodes.find((node) => node.kind === 'tag')?.id).toBe('#style')
    expect(tagged.edges.filter((edge) => edge.to === '#style')).toHaveLength(2)
    const weight = (id: string) => show().nodes.find((node) => node.id === id)?.weight ?? 0
    expect(weight('me/a')).toBe(1)
    expect(weight('me/b')).toBeGreaterThan(1)
    expect(weight('me/b')).toBeLessThan(2)
  })
})

describe('souls in the graph', () => {
  const souls: MemoryGraph = {
    notes: [
      note('app/SOUL'),
      note('app/a'),
      note('app/b'),
      note('app/c'),
      note('app/index', { isIndex: true }),
      note('site/SOUL'),
      note('bots/ada/SOUL'),
      note('me/style')
    ],
    lines: [
      { from: 'app/SOUL', to: 'site/SOUL', kind: 'link' },
      { from: 'app/a', to: 'app/SOUL', kind: 'link' },
      { from: 'app/SOUL', to: 'app/b', kind: 'related', reason: { type: 'tags', tags: ['x'] } }
    ],
    missing: []
  }
  const see = (patch: Partial<GraphSettings> = {}, links: Parameters<typeof visibleGraph>[3] = []) =>
    visibleGraph(souls, { ...GRAPH_DEFAULTS, ...patch }, null, links)
  const parts = (shown: VisibleGraph) => shown.edges.filter((edge) => edge.kind === 'part')

  it('marks the souls of projects and hangs only their loose notes on them', () => {
    expect(see().nodes.flatMap((node) => (node.isSoul ? [node.id] : []))).toEqual(['app/SOUL', 'site/SOUL'])
    expect(parts(see({ indexes: true }))).toEqual([{ from: 'app/c', to: 'app/SOUL', kind: 'part' }])
    expect(parts(see({ related: false })).map((edge) => edge.from)).toEqual(['app/b', 'app/c'])
  })

  it('keeps a soul without lines, and a hanging note still counts as a lone one', () => {
    const only = { ...souls, lines: [] }
    const shown = visibleGraph(only, { ...GRAPH_DEFAULTS, orphans: false }, null)
    expect(ids(shown)).toEqual(['app/SOUL', 'site/SOUL'])
    expect(visibleGraph(only, GRAPH_DEFAULTS, null).nodes.every((node) => node.weight === 0)).toBe(true)
  })

  it("links a bot's soul to the souls of its projects once, and to nothing that is not there", () => {
    const links = botSoulLinks(
      [
        { handle: 'ada', projects: [{ id: '1' }, { id: '2' }, { id: 'gone' }] },
        { handle: 'no-soul', projects: [{ id: '1' }] }
      ],
      { app: { id: '1' }, empty: { id: '2' } }
    )
    expect(links).toHaveLength(3)
    const fromBots = (shown: VisibleGraph) => shown.edges.filter((edge) => edge.from.startsWith('bots/'))
    expect(fromBots(see({}, links))).toEqual([{ from: 'bots/ada/SOUL', to: 'app/SOUL', kind: 'link' }])
    const line = { from: 'app/SOUL', to: 'bots/ada/SOUL', kind: 'link' } as const
    const known = visibleGraph({ ...souls, lines: [line] }, GRAPH_DEFAULTS, null, links)
    expect(fromBots(known)).toEqual([])
  })

  it('does not reach the other notes of a project through its soul', () => {
    expect(ids(around(see(), 'app/c', 3))).toEqual(['app/SOUL', 'app/a', 'app/b', 'app/c', 'site/SOUL'])
    expect(ids(around(see(), 'app/a', 3))).not.toContain('app/c')
    expect(ids(around(see(), 'app/SOUL', 1))).toContain('app/c')
  })

  it('draws a soul larger than the busiest note at any zoom', () => {
    for (const zoom of [0.05, 0.3, 1, 6]) expect(soulRadius(1, zoom)).toBeGreaterThan(dotRadius(10_000, 1, zoom))
  })
})

describe('matchingPaths', () => {
  const body = { file: '', scope: '', date: null, properties: [], byUser: false, title: '', label: '' }

  it('matches titles, labels, text and tags', () => {
    expect(matchingPaths(graph, [], '  ')).toBeNull()
    expect(matchingPaths(graph, [], 'APP/C label')).toEqual(new Set(['app/c']))
    expect(matchingPaths(graph, [{ ...body, path: 'app/d', body: 'Black coffee' }], 'coffee')).toEqual(
      new Set(['app/d'])
    )
    expect(matchingPaths(graph, [], '#sty')).toEqual(new Set(['me/a', 'me/b']))
  })
})

describe('around', () => {
  it('reaches as many steps as asked, both ways along a line', () => {
    const all = show()
    expect(ids(around(all, 'app/c', 0))).toEqual(['app/c'])
    expect(ids(around(all, 'app/c', 1))).toEqual(['me/b', 'app/c', 'app/d'])
    expect(ids(around(all, 'app/c', 2))).toEqual(['me/a', 'me/b', 'app/c', 'app/d'])
    expect(around(all, 'app/c', 1).edges).toHaveLength(2)
    expect(ids(around(all, 'app/alone', 3))).toEqual(['app/alone'])
    expect(ids(around(all, 'nowhere', 1))).toEqual([])
  })
})

describe('folderColors', () => {
  it("keeps each project's colour and gives clashing and removed ones a free colour", () => {
    const colors = folderColors(['me', 'notes', 'app', 'site', 'gone', 'app'], { app: 'red', site: 'red' })
    expect(colors.get('me')).toEqual({ token: '--foreground' })
    expect(colors.get('app')).toEqual({ light: '#dc2626', dark: '#b91c1c' })
    const seen = [...colors.values()].map((color) => JSON.stringify(color))
    expect(new Set(seen).size).toBe(5)
  })

  it('still colours every folder when there are more than colours', () => {
    const folders = Array.from({ length: 40 }, (_, index) => `p${index}`)
    expect(folderColors(folders, {}).size).toBe(40)
    expect(
      new Set([...folderColors(folders.slice(0, 12), {}).values()].map((color) => JSON.stringify(color))).size
    ).toBe(12)
  })

  it('lifts a colour until it reads on the background', () => {
    const lifted = readableOn([29, 78, 216], [20, 20, 19], 3.4)
    expect(contrast(lifted, [20, 20, 19])).toBeGreaterThanOrEqual(3.4)
    expect(readableOn([29, 78, 216], [255, 255, 255], 3.4)).toEqual([29, 78, 216])
  })
})

describe('parseGraphSettings', () => {
  it('falls back for anything that is not a setting', () => {
    for (const raw of [null, 'x', [], 4, {}]) expect(parseGraphSettings(raw)).toEqual(GRAPH_DEFAULTS)
    const parsed = parseGraphSettings({
      search: 4,
      hiddenFolders: ['me', 7],
      tags: 'yes',
      missing: true,
      textSize: 900,
      push: Number.NaN,
      length: -5
    })
    expect(parsed).toEqual({
      ...GRAPH_DEFAULTS,
      hiddenFolders: ['me'],
      missing: true,
      textSize: GRAPH_RANGES.textSize.max,
      length: GRAPH_RANGES.length.min
    })
  })

  it('drops positions that are not two numbers', () => {
    expect(parseGraphPositions({ a: [1, 2], b: [1], c: ['1', 2], d: null, e: [Infinity, 0] })).toEqual({ a: [1, 2] })
    expect(parseGraphPositions([1])).toEqual({})
  })
})

describe('the view', () => {
  const view = { x: 120, y: -40, zoom: 1.5 }

  it('keeps the point under the pointer when zooming', () => {
    const pointer = { x: 300, y: 200 }
    const before = toWorld(view, pointer)
    const next = zoomAt(view, pointer, 4)
    expect(next.zoom).toBe(4)
    expect(toWorld(next, pointer).x).toBeCloseTo(before.x)
    expect(toWorld(next, pointer).y).toBeCloseTo(before.y)
    expect(zoomAt(view, pointer, 1e9).zoom).toBeLessThanOrEqual(8)
    expect(zoomAt(view, pointer, 0).zoom).toBeGreaterThan(0)
  })

  it('fits every dot inside the padding', () => {
    const points = [
      { x: -900, y: 10 },
      { x: 1400, y: 700 }
    ]
    const fitted = fitView(points, { width: 800, height: 600 }, 40, 2)
    for (const point of points) {
      const { x, y } = toScreen(fitted, point)
      expect(x).toBeGreaterThanOrEqual(39.9)
      expect(x).toBeLessThanOrEqual(760.1)
      expect(y).toBeGreaterThanOrEqual(39.9)
      expect(y).toBeLessThanOrEqual(560.1)
    }
    expect(fitView([{ x: 5, y: 5 }], { width: 800, height: 600 }, 40, 2).zoom).toBe(2)
    expect(fitView([], { width: 800, height: 600 }, 40, 2)).toEqual({ x: 400, y: 300, zoom: 1 })
  })

  it('finds the nearest dot under the pointer at any zoom', () => {
    const dots = [
      { id: 'a', x: 0, y: 0, radius: 4 },
      { id: 'b', x: 10, y: 0, radius: 4 }
    ]
    for (const zoom of [0.1, 1, 6]) {
      const at = { x: 50, y: 50, zoom }
      const over = toScreen(at, dots[1] ?? { x: 0, y: 0 })
      expect(hitTest(dots, at, over, 4)?.id).toBe('b')
      expect(hitTest(dots, at, { x: over.x, y: over.y + 9 }, 4)).toBeNull()
    }
  })
})

describe('chooseLabels', () => {
  const box = (id: string, left: number, patch: Partial<LabelBox> = {}): LabelBox => ({
    id,
    left,
    top: 0,
    topAbove: 0,
    width: 50,
    height: 12,
    priority: 1,
    always: false,
    ...patch
  })

  it('keeps the more important of two overlapping titles', () => {
    expect(chooseLabels([box('a', 0), box('b', 30, { priority: 5 }), box('c', 90)])).toEqual(
      new Map([
        ['b', 'below'],
        ['c', 'below']
      ])
    )
    expect(chooseLabels([box('a', 0), box('b', 0, { top: 13 })]).size).toBe(2)
    expect(chooseLabels([box('a', 0), box('b', 10, { topAbove: -20 })]).get('b')).toBe('above')
  })

  it('always shows the hovered dot and its neighbours, and makes room for them', () => {
    const boxes = [box('a', 0, { always: true }), box('b', 20, { always: true }), box('c', 30, { priority: 99 })]
    expect([...chooseLabels(boxes).keys()]).toEqual(['a', 'b'])
  })

  it('leaves out a title that would cover another dot', () => {
    const dot = { left: 40, top: 4, width: 8, height: 8 }
    expect([...chooseLabels([box('a', 0), box('b', 60)], [dot]).keys()]).toEqual(['b'])
    expect([...chooseLabels([box('a', 0, { always: true })], [dot]).keys()]).toEqual(['a'])
  })

  it("lets a soul's title cover notes, but no other soul and no other title", () => {
    const dot = { left: 40, top: 4, width: 8, height: 8 }
    const soul = box('soul', 0, { isOverNotes: true })
    expect(chooseLabels([soul], [{ ...dot, isNote: true }]).size).toBe(1)
    expect(chooseLabels([soul], [{ ...dot, isNote: false }]).size).toBe(0)
    expect([...chooseLabels([soul, box('b', 10, { priority: 9, isOverNotes: true })]).keys()]).toEqual(['b'])
  })

  it('does not change with the order or a shift of all boxes', () => {
    const boxes = Array.from({ length: 60 }, (_, index) =>
      box(`n${index}`, (index * 37) % 400, { top: (index * 11) % 90 })
    )
    const shifted = [...boxes].reverse().map((other) => ({ ...other, left: other.left + 80 }))
    expect(chooseLabels(shifted)).toEqual(chooseLabels(boxes))
  })

  it('fades titles in as the zoom grows, busier dots first', () => {
    expect(labelOpacity(0.1, 0)).toBe(0)
    expect(labelOpacity(2, 0)).toBe(1)
    expect(labelOpacity(0.4, 8)).toBeGreaterThan(labelOpacity(0.4, 0))
    expect(dotRadius(9, 1, 1)).toBeGreaterThan(dotRadius(1, 1, 1))
  })
})

describe('stepTo', () => {
  const dots = [
    { id: 'here', x: 0, y: 0 },
    { id: 'right', x: 100, y: 10 },
    { id: 'near', x: 20, y: 0 },
    { id: 'up', x: 0, y: -50 }
  ]
  const [here = { id: '', x: 0, y: 0 }] = dots

  it('prefers a neighbour in that direction and falls back to any dot there', () => {
    const neighbours = neighboursOf([{ from: 'here', to: 'right', kind: 'link' }]).get('here') ?? new Set<string>()
    expect(stepTo(dots, neighbours, here, { x: 1, y: 0 })?.id).toBe('right')
    expect(stepTo(dots, neighbours, here, { x: 0, y: -1 })?.id).toBe('up')
    expect(stepTo(dots, neighbours, here, { x: -1, y: 0 })).toBeNull()
  })
})

describe('startPositions', () => {
  it('gives every dot its own place', () => {
    const places = startPositions(show().nodes, 70)
    expect(new Set([...places.values()].map(({ x, y }) => `${x.toFixed(3)},${y.toFixed(3)}`)).size).toBe(5)
  })
})
