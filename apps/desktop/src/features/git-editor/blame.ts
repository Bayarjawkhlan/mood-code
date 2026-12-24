import { ipc } from '@/lib/ipc'
import type { GitBlame, GitBlamedCommit } from '@/lib/ipc'
import type { KnownBase } from './types'

const MAX_FILES = 20
// Lines around the cursor asked for at once, so walking down a file does not start Git at every step.
const AROUND = 20

// Every window has its own lanes, so one never ends what another reads.
const WINDOW = crypto.randomUUID()

type Known = { byLine: Map<number, GitBlamedCommit>; isWhole: boolean }

const files = new Map<string, Known>()

const keyOf = (base: KnownBase) => `${base.root}\n${base.commit}\n${base.headName}`

const knownOf = (base: KnownBase): Known => {
  const key = keyOf(base)
  const known = files.get(key) ?? { byLine: new Map(), isWhole: false }
  files.delete(key)
  files.set(key, known)
  const oldest = files.keys().next().value
  if (files.size > MAX_FILES && oldest !== undefined) files.delete(oldest)
  return known
}

const note = (known: Known, { commits, lines }: GitBlame) => {
  for (const { line, count, commit } of lines) {
    const found = commits[commit]
    if (found) for (let at = line; at < line + count; at++) known.byLine.set(at, found)
  }
}

const lineCount = ({ head }: KnownBase) => {
  const lines = head?.lines ?? []
  return lines.at(-1) === '' ? lines.length - 1 : lines.length
}

// `lane` names who asks; the next question there ends this one, which then answers null.
export const blameLine = async (lane: string, base: KnownBase, line: number): Promise<GitBlamedCommit | null> => {
  const known = knownOf(base)
  const there = known.byLine.get(line)
  if (there) return there
  if (base.commit === null || line > lineCount(base)) return null
  const range: [number, number] = [Math.max(line - AROUND, 1), Math.min(line + AROUND, lineCount(base))]
  const blame = await ipc.gitBlame(`${WINDOW} ${lane}`, base.root, base.commit, base.headName, range)
  if (blame) note(known, blame)
  return known.byLine.get(line) ?? null
}

export const blameFile = async (
  lane: string,
  base: KnownBase
): Promise<ReadonlyMap<number, GitBlamedCommit> | null> => {
  const known = knownOf(base)
  if (known.isWhole) return known.byLine
  if (base.commit === null || base.head === null) return new Map()
  const blame = await ipc.gitBlame(`${WINDOW} ${lane}`, base.root, base.commit, base.headName, null)
  if (!blame) return null
  note(known, blame)
  known.isWhole = true
  return known.byLine
}

export const stopBlame = (lane: string) =>
  void ipc
    .gitReadCancel(`${WINDOW} ${lane}`)
    .catch((error: unknown) => console.error('Could not stop reading the blame', error))
