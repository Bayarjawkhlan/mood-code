import '@/lib/page-stub'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { SearchFile } from '@/lib/ipc'

const HOST = '/Users/there/shop'
const HERE = 'remote://env/p1'
const file = (path: string, text = 'x'): SearchFile => ({
  path: `${HOST}/${path}`,
  version: 'v',
  count: 1,
  matches: [{ line: 1, column: 0, length: 1, before: '', text, after: '' }]
})

const files: Array<SearchFile> = []
const replaceStart = vi.fn(() =>
  Promise.resolve({ type: 'done', report: { id: 'e1', written: [], open: [], left: [] } })
)
const editsUndo = vi.fn(() => Promise.resolve({ restored: [`${HOST}/a.ts`], open: [], left: [] }))
vi.mock('@/lib/ipc', () => ({
  ipc: {
    searchStart: (_id: number, _root: string, _query: unknown, _texts: unknown, onFile: (file: SearchFile) => void) => {
      files.forEach(onFile)
      const leftOut = [{ reason: 'binary', count: 1, paths: [`${HOST}/logo.png`] }]
      return Promise.resolve({
        type: 'done',
        summary: { files: 1, matches: 1, limited: false, cancelled: false, leftOut }
      })
    },
    replaceStart,
    editsUndo,
    editsRecent: () => Promise.resolve([{ id: 'e1' }])
  }
}))

const { answerSearchCall, packed, relativeIn } = await import('./remote-calls')

const query = { pattern: 'x', openFiles: [`${HERE}/a.ts`], changedFiles: null }
const send = (call: unknown) => answerSearchCall('d1', HOST, packed(call, relativeIn(HERE)))

beforeEach(() => {
  files.length = 0
  replaceStart.mockClear()
})

describe('a search for another desktop', () => {
  it('answers with paths inside the project only', async () => {
    files.push(file('src/a.ts'))
    const reply = JSON.parse(await send({ type: 'search', id: 1, query, texts: [] }))
    expect(reply.files[0].path).toBe('src/a.ts')
    expect(reply.outcome.summary.leftOut[0].paths).toEqual(['logo.png'])
  })

  it('stays under the size of a frame and says that the list was cut', async () => {
    files.push(file('a.ts', '"'.repeat(1_200_000)), file('b.ts', 'x'.repeat(2_000_000)))
    const text = await send({ type: 'search', id: 1, query, texts: [] })
    const reply = JSON.parse(text)
    expect(JSON.stringify(text).length).toBeLessThan(4 * 1024 * 1024)
    expect(reply.outcome.summary.limited).toBe(true)
  })

  it('replaces at the paths of this side and refuses one that leaves the project', async () => {
    const pick = (path: string) => ({ type: 'replace', id: 1, query, texts: [], picks: [{ path, version: 'v' }] })
    await send(pick(`${HERE}/a.ts`))
    expect(replaceStart.mock.lastCall?.slice(3, 4)).toEqual([[{ path: `${HOST}/a.ts`, version: 'v' }]])
    await expect(send(pick(`${HERE}/../other/a.ts`))).rejects.toThrow('not in the project')
    await expect(send(pick('/etc/hosts'))).rejects.toThrow('not in the project')
    expect(replaceStart).toHaveBeenCalledTimes(1)
  })

  it('undoes only what was replaced in this project', async () => {
    expect(JSON.parse(await send({ type: 'undo', id: 'e1', texts: [] })).restored).toEqual(['a.ts'])
    await expect(send({ type: 'undo', id: 'e2', texts: [] })).rejects.toThrow('no longer')
  })
})
