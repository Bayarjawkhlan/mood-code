// No NonCommercial or NoDerivatives license: Mood Code copies the files to every user and may be sold one day.
const LICENSES = ['CC0 1.0', 'CC BY 3.0', 'CC BY 4.0', 'Own work', 'Written permission'] as const

const NEEDS = ['title', 'artist', 'source', 'license', 'checked'] as const
const DATE = /^\d{4}-\d{2}-\d{2}$/

export type TrackRecord = Record<(typeof NEEDS)[number], string>

export type ReleasedTrack = TrackRecord & {
  id: string
  seconds: number
  file: string
  url: string
  sha256: string
  size: number
}

export const recordProblems = (track: Partial<TrackRecord>, name: string) => {
  const problems = NEEDS.filter((field) => !track[field]?.trim()).map((field) => `${name}: "${field}" is missing.`)
  const { license, checked, source } = track
  if (license?.trim() && !LICENSES.some((allowed) => allowed === license)) {
    problems.push(`${name}: the license "${license}" is not one of ${LICENSES.join(', ')}.`)
  }
  if (checked?.trim() && !DATE.test(checked)) problems.push(`${name}: "checked" must be a date like 2027-01-31.`)
  if (source?.trim() && !source.startsWith('https://')) problems.push(`${name}: "source" must be an https address.`)
  return problems
}
