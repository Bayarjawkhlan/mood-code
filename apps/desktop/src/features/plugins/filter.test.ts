import { describe, expect, it } from 'vitest'
import type { PluginInfo, PluginStatus, PluginToolInfo, ToolFound } from '@/lib/ipc'
import {
  downloadSize,
  isComingSoon,
  leftOutFormatterPlugins,
  nudgeFor,
  outdatedTools,
  pluginForPath,
  splitUpdate,
  suggestedPlugins,
  toolState,
  toolsToDownload,
  toolsToRun,
  updateCount,
  visiblePlugins
} from './filter'
import type { PluginFilters } from './types'

const tool = (id: string, kind: PluginToolInfo['kind'], extra: Partial<PluginToolInfo> = {}): PluginToolInfo => ({
  id,
  name: id,
  roles: ['formatter'],
  kind,
  size: kind === 'download' || kind === 'npm' ? 1_000_000 : 0,
  version: null,
  needs: null,
  commands: kind === 'toolchain' ? [`install ${id}`] : [],
  uninstall: null,
  ...extra
})

const plugin = (
  id: string,
  extensions: Array<string>,
  tools: Array<PluginToolInfo>,
  extra: Partial<PluginInfo> = {}
): PluginInfo => ({
  id,
  name: id.toUpperCase(),
  category: 'language',
  wave: 1,
  extensions,
  fileNames: [],
  tools,
  ...extra
})

const go = plugin(
  'go',
  ['go'],
  [
    tool('gofmt', 'system', { needs: 'go' }),
    tool('gopls', 'toolchain', { needs: 'go' }),
    tool('golangci-lint', 'download', { size: 15_000_000 })
  ]
)
const python = plugin('python', ['py', 'pyi'], [tool('ruff', 'download'), tool('pyright', 'npm')])
const ruby = plugin('ruby', ['rb'], [tool('rubocop', 'toolchain')], { fileNames: ['Gemfile'] })
const lua = plugin('lua', ['lua'], [tool('stylua', 'planned')], { wave: 2 })
const yaml = plugin('yaml', ['yml', 'yaml'], [tool('prettier', 'bundled'), tool('yaml-language-server', 'npm')], {
  wave: 2
})
const icons = plugin('symbols', [], [tool('icons', 'download')], { category: 'iconTheme', name: 'Symbols' })
const catalog = [lua, go, python, ruby, yaml, icons]

const status = (id: string, found: Record<string, ToolFound>, goPath: string | null = '/usr/local/go/bin/go') =>
  ({
    id,
    tools: Object.entries(found).map(([toolId, value]) => ({ id: toolId, found: value, version: null })),
    needs: [{ needs: 'go', path: goPath, version: null }]
  }) as PluginStatus

const filters = (extra: Partial<PluginFilters> = {}): PluginFilters => ({
  tab: 'all',
  category: null,
  query: '',
  ...extra
})

describe('visiblePlugins', () => {
  const installed = { go: { tools: ['gofmt'] } }

  it('lists coming-soon plugins after the installable ones', () => {
    expect(visiblePlugins(catalog, installed, filters()).map((item) => item.id)).toEqual([
      'go',
      'python',
      'ruby',
      'yaml',
      'symbols',
      'lua'
    ])
  })

  it('filters by tab, category and query', () => {
    const ids = (extra: Partial<PluginFilters>) =>
      visiblePlugins(catalog, installed, filters(extra)).map((item) => item.id)
    expect(ids({ tab: 'installed' })).toEqual(['go'])
    expect(ids({ tab: 'notInstalled', category: 'languages' })).toEqual(['python', 'ruby', 'yaml', 'lua'])
    expect(ids({ category: 'iconThemes' })).toEqual(['symbols'])
    expect(ids({ category: 'custom' })).toEqual([])
    expect(ids({ query: 'pyright' })).toEqual(['python'])
    expect(ids({ query: '.rb' })).toEqual(['ruby'])
  })
})

describe('isComingSoon', () => {
  it('holds while any tool is still planned, whatever the wave', () => {
    expect(isComingSoon(lua)).toBe(true)
    expect(isComingSoon(yaml)).toBe(false)
    expect(isComingSoon(go)).toBe(false)
  })
})

describe('pluginForPath', () => {
  it('matches extensions case-insensitively and exact file names', () => {
    expect(pluginForPath(catalog, '/p/main.GO')?.id).toBe('go')
    expect(pluginForPath(catalog, '/p/Gemfile')?.id).toBe('ruby')
    expect(pluginForPath(catalog, '/p/.py')).toBeNull()
    expect(pluginForPath(catalog, '/p/notes.txt')).toBeNull()
  })
})

describe('suggestedPlugins', () => {
  it('keeps the scan order and skips installed and coming-soon plugins', () => {
    const counts = [
      { plugin: 'lua', files: 90 },
      { plugin: 'go', files: 50 },
      { plugin: 'ruby', files: 20 },
      { plugin: 'python', files: 3 }
    ]
    expect(suggestedPlugins(catalog, counts, { go: { tools: [] } }, 4).map((item) => item.id)).toEqual([
      'ruby',
      'python'
    ])
    expect(suggestedPlugins(catalog, counts, {}, 1).map((item) => item.id)).toEqual(['go'])
  })
})

describe('tool states and install plans', () => {
  const goStatus = status('go', {
    gofmt: { type: 'system', path: '/usr/local/go/bin/gofmt', outdated: false },
    gopls: { type: 'missing' },
    'golangci-lint': { type: 'missing' }
  })

  it('tells installed, found, missing and left-out tools apart', () => {
    const [gofmt, gopls, lint] = go.tools as [PluginToolInfo, PluginToolInfo, PluginToolInfo]
    const installed = { tools: ['gofmt', 'gopls'] }
    expect(toolState(gofmt, installed, goStatus.tools[0])).toBe('found')
    expect(toolState(gopls, installed, goStatus.tools[1])).toBe('missing')
    expect(toolState(lint, installed, goStatus.tools[2])).toBe('leftOut')
    expect(
      toolState(lint, undefined, {
        id: 'golangci-lint',
        found: { type: 'managed', path: '/x', version: '2', outdated: false },
        version: '2'
      })
    ).toBe('installed')
    expect(toolState(lua.tools[0] as PluginToolInfo, undefined, undefined)).toBe('planned')
  })

  it('downloads only chosen tools that are missing, and runs toolchain commands only with the language', () => {
    const all = ['gofmt', 'gopls', 'golangci-lint']
    expect(toolsToDownload(go, all, goStatus).map((item) => item.id)).toEqual(['golangci-lint'])
    expect(toolsToDownload(go, ['gofmt', 'gopls'], goStatus)).toEqual([])
    expect(downloadSize(toolsToDownload(go, all, goStatus))).toBe(15_000_000)
    expect(toolsToRun(go, all, goStatus).map((item) => item.id)).toEqual(['gopls'])
    const noGo = status('go', { gopls: { type: 'missing' } }, null)
    expect(toolsToRun(go, all, noGo)).toEqual([])
  })

  it('counts plugins with an outdated copy of an included tool', () => {
    const old: PluginStatus = status('python', {
      ruff: { type: 'managed', path: '/r', version: '0.1.0', outdated: true },
      pyright: { type: 'managed', path: '/p', version: '1', outdated: false }
    })
    expect(outdatedTools(python, { tools: ['ruff', 'pyright'] }, old).map((item) => item.id)).toEqual(['ruff'])
    expect(outdatedTools(python, { tools: ['pyright'] }, old)).toEqual([])
    expect(outdatedTools(python, undefined, old)).toEqual([])
    expect(updateCount(catalog, { python: { tools: ['ruff'] } }, { python: old })).toBe(1)
  })

  it('counts a toolchain tool older than its pin and updates it by its commands', () => {
    const old = status('go', {
      gofmt: { type: 'system', path: '/go/bin/gofmt', outdated: false },
      gopls: { type: 'system', path: '/home/go/bin/gopls', outdated: true },
      'golangci-lint': { type: 'managed', path: '/l', version: '1', outdated: true }
    })
    const all = { tools: ['gofmt', 'gopls', 'golangci-lint'] }
    const outdated = outdatedTools(go, all, old)
    expect(outdated.map((item) => item.id)).toEqual(['gopls', 'golangci-lint'])
    expect(outdatedTools(go, { tools: ['gofmt'] }, old)).toEqual([])
    const { downloads, commands } = splitUpdate(outdated)
    expect(downloads.map((item) => item.id)).toEqual(['golangci-lint'])
    expect(commands.map((item) => item.id)).toEqual(['gopls'])
    expect(updateCount(catalog, { go: { tools: ['gopls'] } }, { go: old })).toBe(1)
  })
})

describe('nudgeFor', () => {
  it('nudges for an uninstalled installable language unless declined in that project', () => {
    const snapshot = { installed: { python: { tools: ['ruff'] } }, declined: { p1: ['go'] } }
    expect(nudgeFor(catalog, snapshot, 'p2', '/a/main.go')?.id).toBe('go')
    expect(nudgeFor(catalog, snapshot, 'p1', '/a/main.go')).toBeNull()
    expect(nudgeFor(catalog, snapshot, 'p2', '/a/app.py')).toBeNull()
    expect(nudgeFor(catalog, snapshot, 'p2', '/a/init.lua')).toBeNull()
    expect(nudgeFor(catalog, snapshot, 'p2', '/a/.github/workflows/ci.yml')?.id).toBe('yaml')
    expect(nudgeFor(catalog, snapshot, 'p2', '/a/notes.txt')).toBeNull()
  })
})

describe('leftOutFormatterPlugins', () => {
  it('lists installed plugins without their formatter, each plugin on its own', () => {
    const installed = {
      typescript: { tools: ['prettier', 'typescript-language-server'] },
      json: { tools: ['vscode-json-language-server'] },
      yaml: { tools: ['prettier', 'yaml-language-server'] },
      go: { tools: ['gopls'] },
      'catppuccin-icons': { tools: ['icons'] }
    }
    expect(leftOutFormatterPlugins(installed)).toEqual(['json', 'go'])
  })
})
