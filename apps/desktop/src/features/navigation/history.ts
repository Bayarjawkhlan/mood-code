import type { ChangeDesc, Text } from '@codemirror/state'

// `line` counts from 1, `column` from 0.
export type Place = { path: string; line: number; column: number }

// `places[at]` is where you are; it follows the cursor until the cursor jumps.
export type PlaceHistory = { places: ReadonlyArray<Place>; at: number }

const MAX_PLACES = 60

// Moves within a few lines are reading and typing, not going somewhere.
const NEAR_LINES = 10

export const NO_PLACES: PlaceHistory = { places: [], at: -1 }

export const isNear = (a: Place, b: Place) => a.path === b.path && Math.abs(a.line - b.line) <= NEAR_LINES

export const visited = ({ places, at }: PlaceHistory, place: Place): PlaceHistory => {
  const current = places[at]
  if (current && isNear(current, place)) return { places: places.with(at, place), at }
  const next = [...places.slice(0, at + 1), place].slice(-MAX_PLACES)
  return { places: next, at: next.length - 1 }
}

// `shown` is the file in front. When it is not the current place's, that place itself is the one to go back to.
export const stepped = ({ places, at }: PlaceHistory, step: 1 | -1, shown: string | null): PlaceHistory | null => {
  const isAway = step === -1 && places[at] !== undefined && places[at].path !== shown
  const next = isAway ? at : at + step
  return places[next] ? { places, at: next } : null
}

const withoutRepeats = ({ places, at }: PlaceHistory): PlaceHistory => {
  const kept: Array<Place> = []
  let next = at
  places.forEach((place, index) => {
    const before = kept.at(-1)
    if (before && isNear(before, place)) {
      if (index <= at) next--
      if (index === at) kept[kept.length - 1] = place
      return
    }
    kept.push(place)
  })
  return { places: kept, at: next }
}

export const edited = (
  history: PlaceHistory,
  path: string,
  before: Text,
  after: Text,
  changes: ChangeDesc
): PlaceHistory => {
  if (!history.places.some((place) => place.path === path)) return history
  const places = history.places.map((place) => {
    if (place.path !== path) return place
    const from = before.line(Math.min(place.line, before.lines))
    const pos = changes.mapPos(Math.min(from.from + place.column, from.to), 1)
    const line = after.lineAt(pos)
    return { path, line: line.number, column: pos - line.from }
  })
  return { ...history, places }
}

export const withPaths = (history: PlaceHistory, pathOf: (path: string) => string | null): PlaceHistory => {
  let { at } = history
  const places = history.places.flatMap((place, index) => {
    const path = pathOf(place.path)
    if (path !== null) return [{ ...place, path }]
    if (index <= history.at) at--
    return []
  })
  return withoutRepeats({ places, at: places.length > 0 ? Math.max(at, 0) : -1 })
}
