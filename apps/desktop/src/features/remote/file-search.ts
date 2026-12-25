import type { CommandOf, FileSearchHit, FileSearchQuery, Outcome, ResultFor } from '@mood-code/protocol'
import { MAX_FILE_GLOBS, MAX_FILE_GLOB_CHARS, MAX_FILE_PATTERN_CHARS } from '@mood-code/protocol'
import { parseRemoteKey } from '@/features/environments/mirror'
import { relayToEnvironment } from '@/features/environments/utils'
import { problemText } from '@/features/search/problems'
import { useWorkspace } from '@/features/workspace/store'
import type { Project } from '@/features/workspace/types'
import { ipc } from '@/lib/ipc'
import type { SearchFile, SearchQuery } from '@/lib/ipc'
import { byteLength } from './clip'
import {
  FILE_SEARCH_CANCEL_AGAIN_MS,
  FILE_SEARCH_FILES_MAX,
  FILE_SEARCH_MATCHES_MAX,
  FILE_SEARCH_MAX_BYTES,
  FILE_SEARCH_STOP_MS
} from './constants'
import { isLocal } from './desktop'
import { failure, noProject, ok } from './lookup'

type FileSearchCommand = CommandOf<'searchInFiles' | 'cancelSearchInFiles'>

const globsOf = (globs: ReadonlyArray<string> | undefined) => (globs ?? []).map((glob) => glob.trim()).filter(Boolean)

export const readFileQuery = (query: FileSearchQuery): SearchQuery | string => {
  const { pattern } = query
  const [include, exclude] = [globsOf(query.include), globsOf(query.exclude)]
  if (pattern === '') return 'Say what to search for.'
  if (pattern.length > MAX_FILE_PATTERN_CHARS) return `Search for at most ${MAX_FILE_PATTERN_CHARS} characters.`
  if (include.length > MAX_FILE_GLOBS || exclude.length > MAX_FILE_GLOBS) return `At most ${MAX_FILE_GLOBS} patterns.`
  if ([...include, ...exclude].some((glob) => glob.length > MAX_FILE_GLOB_CHARS)) return 'That pattern is too long.'
  return {
    pattern,
    matchCase: query.matchCase === true,
    wholeWord: query.wholeWord === true,
    isRegex: query.isRegex === true,
    preserveCase: false,
    replacement: null,
    include,
    exclude,
    ignoredFiles: false,
    openFiles: null,
    changedFiles: null,
    countOnly: false
  }
}

export const hitCollector = (root: string) => {
  const files: Array<FileSearchHit> = []
  let matches = 0
  let bytes = 0
  return {
    files,
    count: () => matches,
    // False once there is more than a phone gets.
    add: ({ path, count, matches: found }: SearchFile) => {
      if (!path.startsWith(`${root}/`)) return true
      const room = FILE_SEARCH_MATCHES_MAX - matches
      if (room <= 0 || files.length >= FILE_SEARCH_FILES_MAX) return false
      const hit: FileSearchHit = {
        path: path.slice(root.length + 1),
        count,
        matches: found
          .slice(0, room)
          .map(({ line, column, length, before, text, after }) => ({ line, column, length, before, text, after }))
      }
      const size = byteLength(JSON.stringify(hit))
      if (bytes + size > FILE_SEARCH_MAX_BYTES) return false
      bytes += size
      matches += hit.matches.length
      files.push(hit)
      return found.length <= room
    }
  }
}

type Running = { projectId: string; searchId: number; stop: () => void }

const running = new Map<string, Running>()

let lastId = 0

export const stopFileSearch = (deviceId: string) => {
  running.get(deviceId)?.stop()
  running.delete(deviceId)
}

const NOTHING_FOUND: ResultFor<'searchInFiles'> = {
  type: 'searchInFiles',
  files: [],
  matches: 0,
  limited: false,
  stopped: false,
  leftOut: 0,
  problem: null
}

const searchHere = async (
  { projectId, searchId, query: asked }: CommandOf<'searchInFiles'>,
  { path: root }: Project,
  deviceId: string
): Promise<Outcome> => {
  const query = readFileQuery(asked)
  if (typeof query === 'string') return failure('badRequest', query)
  stopFileSearch(deviceId)
  const id = ++lastId
  // Two starts can reach Rust in the other order, and the later one ends the rest of its lane: so a lane for each.
  const lane = `remote:${deviceId}:phone:${id}`
  const collector = hitCollector(root)
  let isStopped = false
  let isLimited = false
  const cancel = () => void ipc.searchCancel(id, lane).catch(() => undefined)
  const limit = () => {
    if (isLimited) return
    isLimited = true
    cancel()
  }
  let endNow = () => {}
  const stopped = new Promise<null>((resolve) => {
    endNow = () => resolve(null)
  })
  const entry: Running = {
    projectId,
    searchId,
    stop: () => {
      isStopped = true
      endNow()
      cancel()
      // The first one is lost when it overtakes the start.
      setTimeout(cancel, FILE_SEARCH_CANCEL_AGAIN_MS)
    }
  }
  running.set(deviceId, entry)
  const timer = setTimeout(limit, FILE_SEARCH_STOP_MS)
  try {
    const search = ipc.searchStart(
      id,
      root,
      query,
      [],
      (file) => {
        if (!isStopped && !isLimited && !collector.add(file)) limit()
      },
      lane
    )
    const outcome = await Promise.race([search, stopped])
    if (outcome === null) return ok({ ...NOTHING_FOUND, stopped: true })
    if (outcome.type === 'problem') return ok({ ...NOTHING_FOUND, problem: problemText(outcome.problem) })
    const { summary } = outcome
    return ok({
      type: 'searchInFiles',
      files: collector.files,
      matches: collector.count(),
      limited: isLimited || summary.limited,
      stopped: summary.cancelled && !isLimited,
      leftOut: summary.leftOut.reduce((total, { count }) => total + count, 0),
      problem: null
    })
  } finally {
    clearTimeout(timer)
    if (running.get(deviceId) === entry) running.delete(deviceId)
  }
}

const searchThere = async (
  command: CommandOf<'searchInFiles'>,
  key: { environmentId: string; id: string },
  deviceId: string
): Promise<Outcome> => {
  const { projectId, searchId } = command
  stopFileSearch(deviceId)
  const entry: Running = {
    projectId,
    searchId,
    stop: () => void relayToEnvironment(key.environmentId, { type: 'cancelSearchInFiles', projectId: key.id, searchId })
  }
  running.set(deviceId, entry)
  try {
    return await relayToEnvironment(key.environmentId, { ...command, projectId: key.id })
  } finally {
    if (running.get(deviceId) === entry) running.delete(deviceId)
  }
}

export const handleFileSearchCommand = async (command: FileSearchCommand, deviceId: string): Promise<Outcome> => {
  if (command.type === 'cancelSearchInFiles') {
    const { projectId, searchId } = command
    const entry = running.get(deviceId)
    if (entry?.projectId === projectId && entry.searchId === searchId) stopFileSearch(deviceId)
    return ok({ type: 'cancelSearchInFiles' })
  }
  const project = useWorkspace.getState().projects.find((candidate) => candidate.id === command.projectId)
  if (!project) return noProject(command.projectId)
  if (isLocal(project)) return searchHere(command, project, deviceId)
  const key = parseRemoteKey(project.id)
  return key ? searchThere(command, key, deviceId) : noProject(command.projectId)
}
