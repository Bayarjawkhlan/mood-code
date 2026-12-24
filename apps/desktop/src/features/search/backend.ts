import { t } from '@lingui/core/macro'
import { isRemotePath, parseRemotePath, remoteRoot } from '@/features/environments/mirror'
import { useEnvironments } from '@/features/environments/store'
import { readFileAt } from '@/features/environments/utils'
import { ipc } from '@/lib/ipc'
import type {
  FileRead,
  FindQuery,
  OpenText,
  Refusal,
  ReplacePick,
  ReplacePreview,
  SearchFile,
  SearchQuery
} from '@/lib/ipc'
import { onlyIn, packed, unpacked } from './remote-calls'
import type { SearchCall, SearchReplies } from './remote-calls'
import type { SearchLane } from './types'

const localBackend = {
  search: (
    lane: SearchLane,
    id: number,
    root: string,
    query: SearchQuery,
    texts: Array<OpenText>,
    onFile: (file: SearchFile) => void
  ) => ipc.searchStart(id, root, query, texts, onFile, lane),
  cancel: (id: number) => ipc.searchCancel(id, 'list'),
  cancelReplace: (id: number) => ipc.replaceCancel(id),
  replace: (
    id: number,
    root: string,
    query: FindQuery,
    picks: Array<ReplacePick>,
    texts: Array<OpenText>,
    onProgress: (written: number) => void
  ) => ipc.replaceStart(id, root, query, picks, texts, onProgress),
  preview: (_root: string, query: FindQuery, pick: ReplacePick, texts: Array<OpenText>) =>
    ipc.replacePreview(query, pick, texts),
  undo: (_root: string, id: string, texts: Array<OpenText>) => ipc.editsUndo(id, texts),
  forget: (_root: string, id: string, paths: Array<string>) => ipc.editsForget(id, paths),
  recent: (root: string) => ipc.editsRecent(root)
}

type SearchBackend = typeof localBackend

const PREVIEW_BAR = 0

const REASONS: Record<Exclude<FileRead['type'], 'text'>, Refusal> = {
  missing: { type: 'missing' },
  binary: { type: 'binary' },
  tooLarge: { type: 'tooLarge' },
  start: { type: 'tooLarge' },
  unknownEncoding: { type: 'encoding' },
  notAFile: { type: 'missing' }
}

let previewId = 0

// The file comes over as it does for the editor, and the engine here is the one over there.
const previewHere = async (query: FindQuery, pick: ReplacePick, texts: Array<OpenText>): Promise<ReplacePreview> => {
  let before = texts.find(({ path }) => path === pick.path)?.text
  if (before === undefined) {
    const read = await readFileAt(pick.path)
    if (read.type !== 'text') return { type: 'refused', reason: REASONS[read.type] }
    if (read.version !== pick.version) return { type: 'refused', reason: { type: 'changed' } }
    before = read.text
  }
  const found = await ipc.findInText(PREVIEW_BAR, ++previewId, query, before, [])
  const made = await ipc.replaceInText(query, before, [])
  if (found.type === 'problem') return found
  if (made.type === 'problem') return made
  if (found.type === 'slow' || made.type === 'slow') return { type: 'refused', reason: { type: 'slow' } }
  const { only, skip } = pick
  const isPicked = (at: number) => (only ? only.includes(at) : skip?.includes(at) !== true)
  const picked = new Set<string>()
  for (let at = 0; at < found.marks.length / 2; at++) {
    if (isPicked(at)) picked.add(`${found.marks[at * 2]}:${found.marks[at * 2 + 1]}`)
  }
  let after = ''
  let copied = 0
  for (const { from, to, insert } of made.edits) {
    if (!picked.has(`${from}:${to}`)) continue
    after += before.slice(copied, from) + insert
    copied = to
  }
  return { type: 'done', before, after: after + before.slice(copied) }
}

const remoteBackend = (environmentId: string, projectId: string): SearchBackend => {
  const root = remoteRoot(environmentId, projectId)
  const ask = async <K extends SearchCall['type']>(call: SearchCall & { type: K }): Promise<SearchReplies[K]> => {
    const command = { type: 'projectSearch', projectId, call: packed(call, onlyIn(root)) } as const
    const outcome = await ipc.environmentRequest(environmentId, command)
    if (outcome.status === 'error') {
      if (outcome.error.code !== 'unknownCommand') throw new Error(outcome.error.message)
      const name = useEnvironments.getState().environments.find(({ id }) => id === environmentId)?.name ?? environmentId
      throw new Error(t`Mood Code on ${name} is too old to search and replace from here. Update it there first.`)
    }
    if (outcome.result.type !== 'projectSearch') throw new Error(t`The other computer did not answer the search.`)
    return unpacked<SearchReplies[K]>(outcome.result.reply, (path) => (path.startsWith('/') ? path : `${root}/${path}`))
  }
  return {
    search: async (lane, id, _root, query, texts, onFile) => {
      const { files, outcome } = await ask({ type: 'search', lane, id, query, texts })
      files.forEach(onFile)
      return outcome
    },
    cancel: async (id) => {
      await ask({ type: 'cancel', id })
    },
    cancelReplace: async (id) => {
      await ask({ type: 'cancelReplace', id })
    },
    replace: (id, _root, query, picks, texts) => ask({ type: 'replace', id, query, picks, texts }),
    preview: (_root, query, pick, texts) => previewHere(query, pick, texts),
    undo: (_root, id, texts) => ask({ type: 'undo', id, texts }),
    forget: async (_root, id, paths) => {
      await ask({ type: 'forget', id, paths })
    },
    recent: () => ask({ type: 'recent' })
  }
}

export const backendOf = (root: string): SearchBackend => {
  if (!isRemotePath(root)) return localBackend
  const at = parseRemotePath(root)
  if (!at?.projectId) throw new Error(t`That path is not in a project on the other computer.`)
  return remoteBackend(at.environmentId, at.projectId)
}
