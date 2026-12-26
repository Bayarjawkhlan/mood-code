import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { FileSearchQuery, Outcome } from '@mood-code/protocol'
import '@/lib/test-page'
import { remoteKey } from '@/features/environments/mirror'
import { useWorkspace } from '@/features/workspace/store'
import type { Project, ProjectId } from '@/features/workspace/types'
import type * as Ipc from '@/lib/ipc'
import type { SearchFile } from '@/lib/ipc'
import { FILE_SEARCH_FILES_MAX, FILE_SEARCH_MATCHES_MAX } from './constants'
import { handleFileSearchCommand, hitCollector, readFileQuery, stopFileSearch } from './file-search'

const app = vi.hoisted(() => ({
  files: [] as Array<unknown>,
  cancelled: [] as Array<string>,
  problem: null as unknown,
  // Holds a search open until it is cancelled.
  waits: false,
  ends: new Map<number, () => void>(),
  relayed: [] as Array<unknown>
}))

vi.mock('@/lib/ipc', async (original) => {
  const actual = await original<typeof Ipc>()
  const ipc = {
    ...actual.ipc,
    environmentRequest: (_id: string, command: { type: string }) => {
      app.relayed.push(command)
      return command.type === 'searchInFiles'
        ? new Promise<never>(() => {})
        : Promise.resolve({ status: 'ok', result: { type: command.type } })
    },
    searchCancel: (id: number, lane: string) => {
      app.cancelled.push(lane)
      app.ends.get(id)?.()
      return Promise.resolve()
    },
    searchStart: async (
      id: number,
      _root: string,
      _query: unknown,
      _texts: unknown,
      onFile: (file: SearchFile) => void
    ) => {
      if (app.problem !== null) return { type: 'problem', problem: app.problem }
      for (const file of app.files) onFile(file as SearchFile)
      if (app.waits) await new Promise<void>((resolve) => app.ends.set(id, resolve))
      return {
        type: 'done',
        summary: {
          files: 0,
          matches: 0,
          limited: false,
          cancelled: app.waits,
          leftOut: [{ reason: 'binary', count: 2, paths: [] }]
        }
      }
    }
  }
  return { ...actual, ipc }
})

const ROOT = '/Users/me/app'

const match = (line: number) => ({ line, column: 0, length: 4, before: '', text: 'TODO', after: '' })

const file = (path: string, count = 1): SearchFile => ({
  path,
  version: 'v',
  count,
  matches: Array.from({ length: count }, (_, line) => match(line + 1))
})

const search = (searchId = 1, query: FileSearchQuery = { pattern: 'TODO' }) =>
  handleFileSearchCommand({ type: 'searchInFiles', projectId: 'p1', searchId, query }, 'phone')

const resultOf = (outcome: Outcome) => {
  if (outcome.status !== 'ok' || outcome.result.type !== 'searchInFiles') throw new Error(JSON.stringify(outcome))
  return outcome.result
}

beforeEach(() => {
  Object.assign(app, { files: [], cancelled: [], problem: null, waits: false, ends: new Map(), relayed: [] })
  const project: Project = {
    id: 'p1' as ProjectId,
    name: 'App',
    path: ROOT,
    image: null,
    imageCheckedAt: null,
    pinned: false,
    lastUsedAt: null
  }
  useWorkspace.setState({ projects: [project] })
})

describe('readFileQuery', () => {
  it('never searches ignored files and never replaces', () => {
    expect(readFileQuery({ pattern: 'x', include: [' src/** ', ''] })).toMatchObject({
      include: ['src/**'],
      ignoredFiles: false,
      replacement: null,
      openFiles: null
    })
  })

  it.each<FileSearchQuery>([
    { pattern: '' },
    { pattern: 'x'.repeat(1_001) },
    { pattern: 'x', include: Array(21).fill('a') as Array<string> },
    { pattern: 'x', exclude: ['a'.repeat(201)] }
  ])('refuses a query out of its limits', (query) => {
    expect(readFileQuery(query)).toBeTypeOf('string')
  })
})

describe('hitCollector', () => {
  it('keeps paths inside the project and stops at its limits', () => {
    const collector = hitCollector(ROOT)
    expect(collector.add(file('/etc/passwd'))).toBe(true)
    expect(collector.files).toEqual([])
    expect(collector.add(file(`${ROOT}/a.ts`, FILE_SEARCH_MATCHES_MAX - 1))).toBe(true)
    expect(collector.add(file(`${ROOT}/b.ts`, 3))).toBe(false)
    expect(collector.files.at(-1)).toMatchObject({ path: 'b.ts', count: 3, matches: [{ line: 1 }] })
    expect(collector.count()).toBe(FILE_SEARCH_MATCHES_MAX)
    const many = hitCollector(ROOT)
    for (let at = 0; at < FILE_SEARCH_FILES_MAX; at++) many.add(file(`${ROOT}/${at}`))
    expect(many.add(file(`${ROOT}/last`))).toBe(false)
  })
})

describe('searchInFiles', () => {
  it('gives lines of files as the project names them', async () => {
    app.files = [file(`${ROOT}/src/a.ts`, 2)]
    expect(resultOf(await search())).toMatchObject({
      files: [{ path: 'src/a.ts', count: 2 }],
      matches: 2,
      limited: false,
      stopped: false,
      leftOut: 2,
      problem: null
    })
  })

  it('gives no text of a file that a link leads to outside the project', async () => {
    app.files = [{ ...file(`${ROOT}/link.ts`), locked: { type: 'outside' } }, file(`${ROOT}/a.ts`), file('/etc/passwd')]
    const result = resultOf(await search())
    expect(result.files.map(({ path }) => path)).toEqual(['a.ts'])
    expect(result).toMatchObject({ matches: 1, leftOut: 4 })
  })

  it('says what is wrong with a pattern', async () => {
    app.problem = { type: 'pattern', message: 'unclosed group' }
    expect(resultOf(await search(1, { pattern: '(', isRegex: true })).problem).toContain('unclosed group')
  })

  it('cancels the engine once there is more than a phone gets', async () => {
    app.files = [file(`${ROOT}/a.ts`, FILE_SEARCH_MATCHES_MAX + 5), file(`${ROOT}/b.ts`)]
    const result = resultOf(await search())
    expect(result).toMatchObject({ limited: true, stopped: false, matches: FILE_SEARCH_MATCHES_MAX })
    expect(result.files).toHaveLength(1)
    expect(app.cancelled).toHaveLength(1)
  })

  it('ends for a cancel, a newer search and a phone that leaves', async () => {
    app.waits = true
    const cancelled = search(1)
    await handleFileSearchCommand({ type: 'cancelSearchInFiles', projectId: 'p1', searchId: 9 }, 'phone')
    expect(app.cancelled).toEqual([])
    await handleFileSearchCommand({ type: 'cancelSearchInFiles', projectId: 'p1', searchId: 1 }, 'phone')
    expect(resultOf(await cancelled).stopped).toBe(true)
    const older = search(2)
    const newer = search(3)
    expect(resultOf(await older).stopped).toBe(true)
    expect(new Set(app.cancelled).size).toBe(2)
    stopFileSearch('phone')
    expect(resultOf(await newer).stopped).toBe(true)
  })

  it('keeps the searches of two phones behind one desktop apart', async () => {
    app.waits = true
    const searchFor = (client: string) =>
      handleFileSearchCommand(
        { type: 'searchInFiles', projectId: 'p1', searchId: 1, query: { pattern: 'TODO' }, client },
        'desktop'
      )
    const [first, second] = [searchFor('phone-a'), searchFor('phone-b')]
    expect(app.cancelled).toEqual([])
    const again = searchFor('phone-a')
    expect(resultOf(await first).stopped).toBe(true)
    expect(new Set(app.cancelled).size).toBe(1)
    stopFileSearch('desktop')
    expect(resultOf(await second).stopped).toBe(true)
    expect(resultOf(await again).stopped).toBe(true)
  })

  it('names the phone when it passes a search or its cancel on', () => {
    const id = remoteKey('env', 'p9')
    useWorkspace.setState(({ projects }) => ({
      projects: projects.map((project) => ({ ...project, id: id as ProjectId, environmentId: 'env' }))
    }))
    const query = { pattern: 'TODO' }
    void handleFileSearchCommand({ type: 'searchInFiles', projectId: id, searchId: 1, query }, 'phone-a')
    stopFileSearch('phone-a')
    expect(app.relayed).toMatchObject([
      { type: 'searchInFiles', projectId: 'p9', client: 'phone-a' },
      { type: 'cancelSearchInFiles', projectId: 'p9', searchId: 1, client: 'phone-a' }
    ])
  })

  it('cancels once more, for a cancel that came before the start', async () => {
    vi.useFakeTimers()
    app.waits = true
    const stoppedEarly = search(1)
    stopFileSearch('phone')
    expect(resultOf(await stoppedEarly).stopped).toBe(true)
    vi.runAllTimers()
    expect(app.cancelled).toHaveLength(2)
    vi.useRealTimers()
  })
})
