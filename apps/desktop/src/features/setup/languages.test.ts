import '@/lib/page-stub'
import { describe, expect, it } from 'vitest'
import type { PluginInfo, PluginStatus, PluginToolInfo } from '@/lib/ipc'
import { COMMON_LANGUAGES } from './constants'
import { availableAmong, languageState, offeredLanguages, plannedDownloads } from './languages'

const tool = (id: string, kind: PluginToolInfo['kind']): PluginToolInfo => ({
  id,
  name: id,
  roles: ['formatter'],
  kind,
  size: kind === 'download' ? 1000 : 0,
  version: null,
  needs: null,
  commands: [],
  uninstall: null
})

const plugin = (id: string, tools: Array<PluginToolInfo>): PluginInfo => ({
  id,
  name: id,
  category: 'language',
  wave: 1,
  extensions: [],
  fileNames: [],
  tools
})

const languages = [...COMMON_LANGUAGES, 'json'].map((id) => plugin(id, [tool(`${id}-server`, 'download')]))
const catalog = [...languages, plugin('lua', [tool('stylua', 'planned')])]
const [typescript, html] = languages as [PluginInfo, PluginInfo]

const status = (id: string, isThere: boolean): PluginStatus => ({
  id,
  tools: [
    {
      id: `${id}-server`,
      version: null,
      found: isThere ? { type: 'managed', path: '/x', version: '1', outdated: false } : { type: 'missing' }
    }
  ],
  needs: []
})

const nothing = { installed: {}, statuses: {}, downloads: {}, installing: [] }
const ids = (plugins: ReadonlyArray<PluginInfo>) => plugins.map(({ id }) => id)

describe('the offered languages', () => {
  it('are those of the folder, without the ones nobody can install yet', () => {
    const found = ['json', 'lua', 'rust', 'unheard-of'].map((id) => ({ plugin: id, files: 1 }))
    const offered = offeredLanguages(catalog, found)
    expect([ids(offered.plugins), offered.isFromFolder]).toEqual([['json', 'rust'], true])
  })

  it('are the common ones without a folder, or when it has none', () => {
    for (const found of [[], [{ plugin: 'lua', files: 9 }]]) {
      const offered = offeredLanguages(catalog, found)
      expect([ids(offered.plugins), offered.isFromFolder]).toEqual([COMMON_LANGUAGES, false])
    }
  })
})

describe('the state of a language', () => {
  const server = 'html-css/html-css-server'
  const installed = { 'html-css': { tools: ['html-css-server'] }, typescript: { tools: ['typescript-server'] } }

  it('follows its download, and then says how it ended', () => {
    const running = { status: 'downloading' as const, progress: { downloaded: 1, total: 4 } }
    const installing = ['html-css']
    expect(languageState(html, { ...nothing, installed, installing })).toEqual({ kind: 'waiting' })
    expect(languageState(html, { ...nothing, installed, installing, downloads: { [server]: running } })).toEqual({
      kind: 'downloading',
      percent: 25
    })
    const failed = { [server]: { status: 'failed' as const, message: 'No connection' } }
    expect(languageState(html, { ...nothing, installed, downloads: failed })).toEqual({
      kind: 'failed',
      message: 'No connection'
    })
  })

  it('says installed only after a look at its tools', () => {
    const state = (statuses: Record<string, PluginStatus>) =>
      languageState(html, { ...nothing, installed, statuses }).kind
    expect(state({})).toBe('unknown')
    expect(state({ 'html-css': status('html-css', false) })).toBe('available')
    expect(state({ 'html-css': status('html-css', true) })).toBe('installed')
  })

  it('offers TypeScript while its server is not there, although it counts as installed', () => {
    const state = (statuses: Record<string, PluginStatus>) =>
      languageState(typescript, { ...nothing, installed, statuses }).kind
    expect(state({})).toBe('available')
    expect(state({ typescript: status('typescript', false) })).toBe('available')
    expect(state({ typescript: status('typescript', true) })).toBe('installed')
  })

  it('installs only the ticked ones that are not there or on their way', () => {
    const world = { ...nothing, installed: { rust: { tools: ['rust-server'] } }, installing: ['go'] }
    expect(availableAmong(catalog, ['rust', 'go', 'python', 'unheard-of'], world)).toEqual(['python'])
  })

  it('has no size left for what is already on the computer', () => {
    expect(plannedDownloads(html, undefined, undefined)).toHaveLength(1)
    expect(plannedDownloads(html, undefined, status('html-css', true))).toEqual([])
  })
})
