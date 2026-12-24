import { inShownOrder } from '@/features/jobs/issues'

// `place` is the repository or team an issue was picked in. It decides the project, so a pick outlives a switch.
// `placeName` is empty where `name` is unique without it.
export type Pick = { place: string; placeName: string; id: string; name: string }

export type Picks = ReadonlyArray<Pick>

const isSame = (a: Pick, b: Pick) => a.place === b.place && a.id === b.id

export const isPicked = (picks: Picks, pick: Pick) => picks.some((other) => isSame(other, pick))

export const withPick = (picks: Picks, pick: Pick, isWanted: boolean): Picks => {
  const others = picks.filter((other) => !isSame(other, pick))
  return isWanted ? [...others, pick] : others
}

const byPlace = (picks: Picks, place: string, shown: ReadonlyArray<string>) => {
  const places = [...new Set(picks.map((pick) => pick.place))]
  return places.map((each) => {
    const ids = picks.filter((pick) => pick.place === each).map(({ id }) => id)
    return { place: each, ids: each === place ? inShownOrder(ids, shown) : ids }
  })
}

export type AddIssues = (place: string, ids: Array<string>) => Promise<ReadonlyArray<string>>

// Resolves to the picks that could not be added.
export const addPicks = async (
  picks: Picks,
  place: string,
  shown: ReadonlyArray<string>,
  add: AddIssues
): Promise<Picks> => {
  let left = picks
  for (const group of byPlace(picks, place, shown)) {
    // One after the other, so the jobs come in the order of the places.
    const failed = new Set(await add(group.place, group.ids))
    left = left.filter((pick) => pick.place !== group.place || failed.has(pick.id))
  }
  return left
}

const MAX_NAMES = 8

export const pickNames = (picks: Picks, place: string, max = MAX_NAMES) => {
  const names = picks.map((pick) => (pick.place === place ? pick.name : `${pick.placeName} ${pick.name}`.trim()))
  // One more name is no longer than "and 1 more".
  const count = names.length <= max + 1 ? names.length : max
  return { all: names, shown: names.slice(0, count), more: names.length - count }
}
