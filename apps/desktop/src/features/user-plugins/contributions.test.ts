import { describe, expect, it, vi } from 'vitest'
import { paletteGroups } from '@/features/shortcuts/utils'
import { customThemes, parsePluginThemes, parseUserThemes } from '@/features/themes/utils'
import type { PluginContributes, UserPlugin } from '@/lib/ipc'
import { buildCommands } from './commands'
import {
  activePlugins,
  automationTemplates,
  botTemplates,
  commandEntries,
  iconThemes,
  keptThemes,
  languageServers,
  matchesFileType,
  parseItemId,
  parseProblems,
  prompts,
  replacedItem,
  statusItems,
  themeRefs,
  toolTabs,
  visibleTabs
} from './contributions'

// `lib/i18n` sets the page's language when it loads.
vi.hoisted(() => vi.stubGlobal('document', { documentElement: {} }))

const contributes: PluginContributes = {
  tools: [{ id: 'todos', title: 'Todos', icon: 'list-todo', entry: 'index.html' }],
  themes: [{ id: 'dusk', title: 'Dusk', kind: 'dark', path: 'dusk.json' }],
  iconThemes: [{ id: 'mono', title: 'Mono', path: 'icons.json' }],
  formatters: [],
  languageServers: [
    { id: 'zls', title: 'Zig', fileTypes: ['.zig'], languageId: 'zig', command: ['zls'], install: null }
  ],
  commands: [
    { id: 'open', title: 'Open todos', action: { type: 'openTool', tool: 'todos' } },
    { id: 'triage', title: 'Triage', action: { type: 'insertPrompt', prompt: 'triage' } }
  ],
  keybindings: [{ command: 'open', key: 'Alt+Shift+Meta+KeyT' }],
  statusItems: [{ id: 'count', text: '0 todos', tool: 'todos' }],
  prompts: [{ id: 'triage', title: 'Triage', path: 'triage.md' }],
  botTemplates: [{ id: 'moss', title: 'Moss', description: 'Reviews.', path: 'moss.json' }],
  automationTemplates: [
    {
      id: 'audit',
      title: 'Audit',
      description: 'Looks.',
      when: { type: 'github', event: 'ciFailed' },
      workspace: 'checkout',
      path: 'audit.md'
    }
  ]
}

const plugin = (id: string, changes: Partial<UserPlugin> = {}): UserPlugin => ({
  id,
  name: `Plugin ${id}`,
  source: { type: 'folder', path: `/plugins/${id}` },
  enabled: true,
  health: 'ready',
  problems: [],
  commands: [],
  dir: `/plugins/${id}`,
  revision: '1',
  stuckTools: [],
  manifest: {
    id,
    name: `Plugin ${id}`,
    version: '1.0.0',
    description: '',
    author: null,
    homepage: null,
    icon: null,
    permissions: [],
    network: [],
    programs: [],
    contributes
  },
  ...changes
})

const theme = (id: string) => ({ id, label: 'Dusk', scheme: 'dark' as const, tokens: { '--background': '#101010' } })

describe('what plugins add', () => {
  it('gives every contribution an id of its plugin', () => {
    const plugins = [plugin('a'), plugin('b')]
    expect(toolTabs(plugins).map(({ id }) => id)).toEqual(['plugin:a/todos', 'plugin:b/todos'])
    expect(themeRefs(plugins).map(({ id }) => id)).toEqual(['plugin-a--dusk', 'plugin-b--dusk'])
    expect(iconThemes(plugins).map(({ id }) => id)).toEqual(['plugin-a--mono', 'plugin-b--mono'])
    expect(languageServers(plugins).map(({ id }) => id)).toEqual(['user:a/zls', 'user:b/zls'])
    expect(commandEntries(plugins).map(({ id }) => id)).toEqual([
      'plugin.a.open',
      'plugin.a.triage',
      'plugin.b.open',
      'plugin.b.triage'
    ])
    expect(prompts(plugins)).toHaveLength(2)
    expect(botTemplates(plugins)[1]).toMatchObject({ key: 'b/moss', pluginName: 'Plugin b' })
    expect(automationTemplates(plugins)[0]).toMatchObject({
      key: 'a/audit',
      pluginName: 'Plugin a',
      when: { type: 'github', event: 'ciFailed', repos: [], filters: [] }
    })
    expect(statusItems(plugins).map(({ key }) => key)).toEqual(['a/count', 'b/count'])
  })

  it.each([
    ['off', { enabled: false }],
    ['held back', { health: 'review' as const }],
    ['broken', { health: 'broken' as const }],
    ['without a manifest', { manifest: null }]
  ])('takes everything of a plugin away when it is %s', (_, changes) => {
    const plugins = [plugin('a', changes)]
    expect(activePlugins(plugins)).toEqual([])
    for (const list of [
      toolTabs,
      themeRefs,
      iconThemes,
      languageServers,
      commandEntries,
      prompts,
      statusItems,
      botTemplates,
      automationTemplates
    ])
      expect(list(plugins)).toEqual([])
  })

  it('restarts a language server when its plugin or command changes', () => {
    const [before] = languageServers([plugin('a')])
    const [after] = languageServers([plugin('a', { revision: '2' })])
    expect(before?.id).toBe(after?.id)
    expect(before?.version).not.toBe(after?.version)
  })

  it('splits item ids only where the plugin ends', () => {
    expect(parseItemId('plugin-quiet-dark--dusk-blue')).toEqual({ pluginId: 'quiet-dark', id: 'dusk-blue' })
    expect(parseItemId('user-1a2b')).toBeNull()
    expect(parseItemId('plugin-a--b--c')).toBeNull()
  })
})

describe('themes of plugins', () => {
  it('are kept apart from the themes the user made', () => {
    const raw = [theme('plugin-a--dusk'), theme('user-1a2b')]
    expect(parsePluginThemes(raw).map(({ id }) => id)).toEqual(['plugin-a--dusk'])
    expect(parseUserThemes(raw).map(({ id }) => id)).toEqual(['user-1a2b'])
    const settings = { userThemes: parseUserThemes(raw), pluginThemes: parsePluginThemes(raw) }
    expect(customThemes(settings).map(({ id }) => id)).toEqual(['user-1a2b', 'plugin-a--dusk'])
  })

  it('stay while a manifest is half typed, and go when the plugin is off', () => {
    const saved = parsePluginThemes([theme('plugin-a--dusk')])
    expect(keptThemes(saved, [plugin('a', { health: 'broken' })])).toEqual(saved)
    expect(keptThemes(saved, [plugin('a', { health: 'broken', enabled: false })])).toEqual([])
    expect(keptThemes(saved, [])).toEqual([])
  })

  it('fall back to the default when the chosen one is gone', () => {
    const chosen = 'plugin-a--dusk'
    expect(replacedItem(chosen, [chosen], [plugin('a')], 'dark')).toBeNull()
    expect(replacedItem(chosen, [], [plugin('a', { enabled: false })], 'dark')).toBe('dark')
    expect(replacedItem(chosen, [], [], 'dark')).toBe('dark')
    expect(replacedItem(chosen, [], [plugin('a', { health: 'broken' })], 'dark')).toBeNull()
    expect(replacedItem('user-1a2b', [], [], 'dark')).toBeNull()
  })
})

describe('commands of plugins', () => {
  const entries = commandEntries([plugin('a'), plugin('b')])

  it('leave a taken shortcut with its owner and say who that is', () => {
    const { commands, taken } = buildCommands(entries, { commands: [], overrides: {} }, vi.fn())
    expect(commands.map(({ defaultKeys }) => defaultKeys)).toEqual(['Alt+Shift+Meta+KeyT', null, null, null])
    expect(taken).toEqual({
      'plugin.b.open': { title: 'Open todos', keys: 'Alt+Shift+Meta+KeyT', by: 'Open todos' }
    })
  })

  it('never take a shortcut of the system or a bare key', () => {
    for (const key of ['Meta+KeyC', 'Meta+KeyQ', 'Shift+KeyA']) {
      const [first] = entries
      if (!first) throw new Error('no entry')
      const { commands, taken } = buildCommands([{ ...first, wanted: key }], { commands: [], overrides: {} }, vi.fn())
      expect(commands[0]?.defaultKeys).toBeNull()
      expect(Object.keys(taken)).toEqual(['plugin.a.open'])
    }
  })

  it('stand under the name of their plugin in the palette', () => {
    const { commands } = buildCommands(entries, { commands: [], overrides: {} }, vi.fn())
    expect(paletteGroups(commands).map(({ heading, commands: group }) => [heading, group.length])).toEqual([
      ['Plugin a', 2],
      ['Plugin b', 2]
    ])
  })

  it('run the entry they were made from', () => {
    const run = vi.fn()
    const { commands } = buildCommands(entries, { commands: [], overrides: {} }, run)
    void commands[2]?.run({ target: null, navigate: vi.fn() })
    expect(run).toHaveBeenCalledWith(entries[2])
  })
})

it('matches file types by extension or whole name', () => {
  expect(matchesFileType(['.zig'], '/a/main.ZIG')).toBe(true)
  expect(matchesFileType(['Dockerfile'], '/a/dockerfile')).toBe(true)
  expect(matchesFileType(['Dockerfile'], '/a/my.dockerfile')).toBe(false)
  expect(matchesFileType(['.env'], '/a/.env')).toBe(false)
})

it('keeps a hidden tab only while it is open', () => {
  const tabs = [{ id: 'git' }, { id: 'plugin:a/todos' }]
  expect(visibleTabs(tabs, ['plugin:a/todos'], 'git')).toEqual([{ id: 'git' }])
  expect(visibleTabs(tabs, ['plugin:a/todos'], 'plugin:a/todos')).toEqual(tabs)
})

it('reads the place of a problem from its line', () => {
  expect(parseProblems('contributes.tools[0].entry: The file is missing.\nNot a plugin: no manifest')).toEqual([
    { path: 'contributes.tools[0].entry', message: 'The file is missing.' },
    { path: '', message: 'Not a plugin: no manifest' }
  ])
})
