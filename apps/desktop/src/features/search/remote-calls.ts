import { ipc } from '@/lib/ipc'
import type { FindQuery, OpenText, ReplacePick, SearchFile, SearchQuery } from '@/lib/ipc'
import type { SearchLane } from './types'

// What one desktop asks another to do in a project; every path in it, and in the answer, is relative to the project.
export type SearchCall =
  | { type: 'search'; lane: SearchLane; id: number; query: SearchQuery; texts: Array<OpenText> }
  | { type: 'cancel'; id: number }
  | { type: 'cancelReplace'; id: number }
  | { type: 'replace'; id: number; query: FindQuery; picks: Array<ReplacePick>; texts: Array<OpenText> }
  | { type: 'undo'; id: string; texts: Array<OpenText> }
  | { type: 'forget'; id: string; paths: Array<string> }
  | { type: 'recent' }

type SearchReply = { files: Array<SearchFile>; outcome: Awaited<ReturnType<typeof ipc.searchStart>> }

export type SearchReplies = {
  search: SearchReply
  cancel: null
  cancelReplace: null
  replace: Awaited<ReturnType<typeof ipc.replaceStart>>
  undo: Awaited<ReturnType<typeof ipc.editsUndo>>
  forget: null
  recent: Awaited<ReturnType<typeof ipc.editsRecent>>
}

// A frame between two desktops holds 4 MB, and the answer is a JSON text inside another.
const MAX_REPLY_BYTES = 3_300_000

const PATH_LISTS = new Set(['openFiles', 'changedFiles', 'restored', 'paths'])

// Works on a file path wherever JSON holds one, both when it is written and when it is read.
const pathsWith = (change: (path: string) => string) => (key: string, value: unknown) => {
  if (key === 'path' && typeof value === 'string') return change(value)
  if (!PATH_LISTS.has(key) || !Array.isArray(value)) return value
  return value.map((item: unknown) => (typeof item === 'string' ? change(item) : item))
}

export const relativeIn = (root: string) => (path: string) =>
  path.startsWith(`${root}/`) ? path.slice(root.length + 1) : path

// For what goes to another computer: a path of any other project stops it instead of going along.
export const onlyIn = (root: string) => (path: string) => {
  if (!path.startsWith(`${root}/`)) throw new Error(`${path} is not in the project`)
  return path.slice(root.length + 1)
}

// The other side may be anyone with a pairing, so a path may not leave the project.
export const absoluteIn = (root: string) => (path: string) => {
  if (path === '' || path.startsWith('/') || path.split('/').includes('..')) {
    throw new Error(`${path} is not in the project`)
  }
  return `${root}/${path}`
}

export const packed = (value: unknown, change: (path: string) => string) => JSON.stringify(value, pathsWith(change))

export const unpacked = <T>(text: string, change: (path: string) => string): T => JSON.parse(text, pathsWith(change))

const sizeOf = (value: unknown) => new TextEncoder().encode(JSON.stringify(JSON.stringify(value))).length

const checkOwn = async (root: string, id: string) => {
  const recent = await ipc.editsRecent(root)
  if (!recent.some((edit) => edit.id === id)) throw new Error('That replacement can no longer be undone.')
}

const answer = async (lane: string, root: string, call: SearchCall): Promise<SearchReplies[SearchCall['type']]> => {
  switch (call.type) {
    case 'search': {
      const files: Array<SearchFile> = []
      let size = 0
      let isCut = false
      const outcome = await ipc.searchStart(
        call.id,
        root,
        call.query,
        call.texts,
        (file) => {
          size += sizeOf(file)
          if (size > MAX_REPLY_BYTES) isCut = true
          else files.push(file)
        },
        `${lane}:${call.lane}`
      )
      if (!isCut || outcome.type !== 'done') return { files, outcome }
      return { files, outcome: { ...outcome, summary: { ...outcome.summary, limited: true } } }
    }
    case 'cancel':
      await ipc.searchCancel(call.id, `${lane}:list`)
      return null
    case 'cancelReplace':
      await ipc.replaceCancel(call.id, lane)
      return null
    case 'replace':
      return ipc.replaceStart(call.id, root, call.query, call.picks, call.texts, () => {}, lane)
    case 'undo':
      await checkOwn(root, call.id)
      return ipc.editsUndo(call.id, call.texts)
    case 'forget':
      await checkOwn(root, call.id)
      await ipc.editsForget(call.id, call.paths)
      return null
    case 'recent':
      return ipc.editsRecent(root)
  }
}

export const answerSearchCall = async (deviceId: string, root: string, text: string) => {
  const call = unpacked<SearchCall>(text, absoluteIn(root))
  return packed(await answer(`remote:${deviceId}`, root, call), relativeIn(root))
}
