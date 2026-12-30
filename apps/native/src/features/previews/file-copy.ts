import { useEffect, useRef, useState } from 'react'

import { randomUUID } from 'expo-crypto'
import { Directory, File, Paths } from 'expo-file-system'

import { errorMessage, request } from '@/connection/session'
import { copyPieces } from '@/features/previews/pieces'

const MB = 1024 * 1024

export const MAX_BYTES = 20 * MB
export const MAX_MODEL_BYTES = 100 * MB

// Up to this size a file comes without asking. Matches MAX_UNASKED_BYTES on the desktop.
const MAX_UNASKED_BYTES = 10 * MB

const MAX_KEPT_BYTES = 1024 * MB

const MAX_TRIES = 3

type Version = { size: number; modifiedMs: number }

type Kept = Version & { file: File }

export type CopyState =
  | { status: 'checking' }
  | { status: 'failed'; message: string }
  | { status: 'tooLarge'; size: number }
  | { status: 'asks'; size: number }
  | { status: 'loading'; size: number; loaded: number }
  | { status: 'ready'; size: number; file: File }

const kept = new Map<string, Kept>()

let folder: Directory | null = null

// Nothing from an earlier run is known here, so the first copy of a run clears what that run left.
function copiesFolder() {
  if (folder) return folder
  const made = new Directory(Paths.cache, 'previews')
  if (made.exists) made.delete()
  made.create({ intermediates: true, idempotent: true })
  folder = made
  return made
}

const keyOf = (projectId: string, path: string) => `${projectId}\n${path}`

function forget(key: string) {
  const copy = kept.get(key)
  kept.delete(key)
  if (copy?.file.parentDirectory.exists) copy.file.parentDirectory.delete()
}

function makeRoom() {
  let total = [...kept.values()].reduce((sum, copy) => sum + copy.size, 0)
  // A Map gives its oldest entry first.
  for (const [key, copy] of [...kept].slice(0, -1)) {
    if (total <= MAX_KEPT_BYTES) return
    forget(key)
    total -= copy.size
  }
}

// A piece waits behind live messages and may cross a weak connection.
const TIMEOUT_MS = 60_000

const ask = (projectId: string, path: string, offset: number, maxBytes: number) =>
  request({ type: 'filePiece', projectId, path, offset, maxBytes }, TIMEOUT_MS)

type Fetch = { onProgress?: (version: Version, loaded: number) => void; isCancelled?: () => boolean }

async function fetchCopy(projectId: string, path: string, first: Version, { onProgress, isCancelled }: Fetch = {}) {
  let version = first
  for (let tries = 0; tries < MAX_TRIES; tries++) {
    const parent = new Directory(copiesFolder(), randomUUID())
    parent.create()
    const file = new File(parent, path.split('/').pop() ?? 'file')
    let outcome: Awaited<ReturnType<typeof copyPieces>> | null = null
    try {
      file.create()
      outcome = await copyPieces({
        ...version,
        ask: (offset, maxBytes) => ask(projectId, path, offset, maxBytes),
        write: (data) => file.write(data, { encoding: 'base64', append: true }),
        onProgress: (loaded) => onProgress?.(version, loaded),
        isCancelled: () => isCancelled?.() ?? false
      })
    } finally {
      if (outcome !== 'done') parent.delete()
    }
    if (outcome === 'cancelled') return null
    if (outcome === 'done') {
      const key = keyOf(projectId, path)
      forget(key)
      kept.set(key, { ...version, file })
      makeRoom()
      return file
    }
    const { size, modifiedMs } = await ask(projectId, path, 0, 0)
    version = { size, modifiedMs }
  }
  throw new Error('The file keeps changing.')
}

function keptCopy(projectId: string, path: string, { size, modifiedMs }: Version) {
  const copy = kept.get(keyOf(projectId, path))
  return copy?.size === size && copy.modifiedMs === modifiedMs ? copy.file : null
}

// The desktop refuses a phone with too many open requests, its other requests too.
const MAX_BESIDE = 4

const waiting: (() => void)[] = []

let running = 0

async function inTurn<T>(run: () => Promise<T>) {
  if (running === MAX_BESIDE) await new Promise<void>((resolve) => waiting.push(resolve))
  else running++
  try {
    return await run()
  } finally {
    const next = waiting.shift()
    if (next) next()
    else running--
  }
}

const beside = new Map<string, Promise<File | null>>()

async function fetchBeside(projectId: string, path: string) {
  try {
    const version = await ask(projectId, path, 0, 0)
    if (version.size > MAX_UNASKED_BYTES) return null
    return keptCopy(projectId, path, version) ?? (await fetchCopy(projectId, path, version))
  } catch {
    return null
  }
}

// For the small files beside a page, a model or a document. Null when there is none, or it is too large to fetch unasked.
// A picture that stands twice in a document is fetched once: a second copy would take the first one's place.
export function readBeside(projectId: string, path: string): Promise<File | null> {
  const key = keyOf(projectId, path)
  const known = beside.get(key)
  if (known) return known
  const fetching = inTurn(() => fetchBeside(projectId, path)).finally(() => beside.delete(key))
  beside.set(key, fetching)
  return fetching
}

export function useFileCopy(projectId: string, path: string, maxBytes: number | null) {
  const [state, setState] = useState<CopyState>({ status: 'checking' })
  const [attempt, setAttempt] = useState({ isWanted: false })
  const stopRef = useRef<() => void>(undefined)

  useEffect(() => {
    let isCurrent = true
    stopRef.current = () => {
      isCurrent = false
    }

    const run = async () => {
      const version = await ask(projectId, path, 0, 0)
      if (!isCurrent) return
      const { size } = version
      const known = keptCopy(projectId, path, version)
      if (known) return setState({ status: 'ready', size, file: known })
      if (maxBytes !== null && size > maxBytes) return setState({ status: 'tooLarge', size })
      if (size > MAX_UNASKED_BYTES && !attempt.isWanted) return setState({ status: 'asks', size })
      setState({ status: 'loading', size, loaded: 0 })
      const file = await fetchCopy(projectId, path, version, {
        isCancelled: () => !isCurrent,
        onProgress: (current, loaded) => {
          if (isCurrent) setState({ status: 'loading', size: current.size, loaded })
        }
      })
      if (file && isCurrent) setState({ status: 'ready', size: file.size, file })
    }

    run().catch((error: unknown) => {
      if (isCurrent) setState({ status: 'failed', message: errorMessage(error) })
    })
    return () => {
      isCurrent = false
    }
  }, [projectId, path, maxBytes, attempt])

  const start = (isWanted: boolean) => {
    setState({ status: 'checking' })
    setAttempt({ isWanted })
  }

  const cancel = (size: number) => {
    stopRef.current?.()
    setState({ status: 'asks', size })
  }

  return { state, start, cancel }
}
