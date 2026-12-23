import { isRemotePath } from '@/features/environments/mirror'
import { useGit } from '@/features/git/store'
import { ipc } from '@/lib/ipc'
import type { GitBlob, GitFileBase } from '@/lib/ipc'
import { linesOf } from './lines'
import type { Lines } from './lines'
import { useGitEditor } from './store'
import type { FileBase, KnownBase } from './types'

const REFRESH_MS = 200
const MAX_TEXTS = 24

// Texts by blob id, the ones used last at the end, so a change of the index sends only what is new.
const texts = new Map<string, Lines>()

const watched = new Map<string, number>()

const loading = new Map<string, Promise<FileBase>>()

const textOf = (blob: GitBlob | null) => {
  if (!blob) return null
  const lines = blob.text === null ? texts.get(blob.id) : linesOf(blob.text)
  if (!lines) throw new Error(`Git answered without the text of ${blob.id}`)
  texts.delete(blob.id)
  texts.set(blob.id, lines)
  return { id: blob.id, lines }
}

const known = (answer: GitFileBase): FileBase => {
  if (answer.type === 'none') return answer
  const head = textOf(answer.head)
  const index = head && answer.index?.id === head.id ? head : textOf(answer.index)
  for (const id of texts.keys()) {
    if (texts.size <= MAX_TEXTS) break
    if (id !== head?.id && id !== index?.id) texts.delete(id)
  }
  return { ...answer, head, index }
}

const read = async (path: string): Promise<FileBase> => {
  if (isRemotePath(path)) return { type: 'none', reason: 'remote' }
  const ids = [...texts.keys()]
  const answer = await ipc.gitFileBase(path, ids)
  const isMissing = (blob: GitBlob | null) => blob !== null && blob.text === null && !texts.has(blob.id)
  // Another file may have pushed the text out meanwhile.
  if (answer.type === 'known' && (isMissing(answer.head) || isMissing(answer.index)))
    return known(await ipc.gitFileBase(path, []))
  return known(answer)
}

const isSameBase = (a: FileBase | undefined, b: FileBase) => {
  if (a === undefined || a.type !== b.type) return false
  if (a.type === 'none' || b.type === 'none') return a.type === 'none' && b.type === 'none' && a.reason === b.reason
  return (
    a.commit === b.commit &&
    a.head?.id === b.head?.id &&
    a.index?.id === b.index?.id &&
    a.root === b.root &&
    a.name === b.name &&
    a.headName === b.headName
  )
}

// What Git has now, also for a file no editor shows.
export const loadBase = async (path: string): Promise<FileBase> => {
  const run = read(path).catch((error: unknown): FileBase => {
    console.error('Could not ask Git about', path, error)
    return { type: 'none', reason: 'failed' }
  })
  loading.set(path, run)
  const base = await run
  // An answer that came after a later question is older than the one shown.
  if (loading.get(path) !== run) return base
  loading.delete(path)
  const before = useGitEditor.getState().bases[path]
  if (watched.has(path) && !isSameBase(before, base)) useGitEditor.getState().setBase(path, base)
  return base
}

let timer: ReturnType<typeof setTimeout> | undefined

const refreshBases = () => {
  clearTimeout(timer)
  timer = setTimeout(() => {
    for (const path of watched.keys()) void loadBase(path)
  }, REFRESH_MS)
}

let isListening = false

// A commit in a terminal moves the last commit without a change to any file, so Git's own files count too. A worktree
// keeps those elsewhere; there the next change of a file, or coming back to the window, brings the news.
const listen = () => {
  if (isListening) return
  isListening = true
  useGit.subscribe((state, previous) => {
    if (state.status !== previous.status) refreshBases()
  })
  ipc.onGitChanged(refreshBases).catch((error: unknown) => console.error('Could not follow Git', error))
  window.addEventListener('focus', refreshBases)
}

export const watchBase = (path: string) => {
  listen()
  const count = watched.get(path) ?? 0
  watched.set(path, count + 1)
  if (count === 0) void loadBase(path)
  return () => {
    const left = (watched.get(path) ?? 1) - 1
    if (left > 0) {
      watched.set(path, left)
      return
    }
    watched.delete(path)
    // CodeMirror drops a file's plugins while a store may be telling its listeners, so the store waits.
    queueMicrotask(() => {
      if (!watched.has(path)) useGitEditor.getState().setBase(path, undefined)
    })
  }
}

export const baseOf = (path: string) => useGitEditor.getState().bases[path]

const EMPTY: Lines = ['']

export const headLines = (base: KnownBase): Lines => base.head?.lines ?? EMPTY

export const indexLines = (base: KnownBase): Lines => {
  if (base.index && base.index.id === base.head?.id) return headLines(base)
  return base.index?.lines ?? EMPTY
}
