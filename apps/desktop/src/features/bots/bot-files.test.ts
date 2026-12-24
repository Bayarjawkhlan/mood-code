import { describe, expect, it } from 'vitest'
import type { McpRow, Repeat, ScmProviderStatus, Trigger } from '@/lib/ipc'
import { connectorState, isConnectedOnly, needsSetup } from './connectors'
import { FACE_CHARACTERS, FACE_COLORS, faceFromName, faceOf } from './faces'
import { botHandle, freeHandle, isHandle } from './handles'
import { countHidden, hiddenRuns } from './hidden'
import { privateNamesOf, privateSpans } from './private'
import { botSkillName, newSkillText, skillFileName, skillOfFile } from './skills'
import { kickoffText, soulText } from './soul'
import { cronTimes, isTooLongToShare, sharedTriggers, starterOf } from './starters'
import { TEMPLATE_SKILLS, skillDescription, templateSkill } from './templates/skills'
import { wantsNotice } from './views'

describe('faces', () => {
  it('gives a name the same face every time, and different names different ones', () => {
    expect(faceFromName('Moss')).toEqual(faceFromName(' moss '))
    const names = ['Moss', 'Juno', 'Basil', 'Wren', 'Otis', 'Miso', 'Hazel', 'Pip']
    const faces = new Set(names.map((name) => JSON.stringify(faceFromName(name))))
    expect(faces.size).toBeGreaterThan(5)
    for (const name of names) {
      const face = faceFromName(name)
      expect(FACE_CHARACTERS).toContain(face.character)
      expect(FACE_COLORS).toContain(face.color)
    }
  })

  it('keeps a chosen face', () => {
    const face = { type: 'drawn', character: 'sly', color: 'red' } as const
    expect(faceOf({ name: 'Moss', face })).toBe(face)
    expect(faceOf({ name: 'Moss', face: null })).toEqual(faceFromName('Moss'))
  })
})

describe('hidden characters', () => {
  const marks = (text: string) => hiddenRuns(text).flatMap((run) => (run.isHidden ? [run.text] : []))

  it('marks text that a reader would not see', () => {
    expect(marks('Be\u200bcareful')).toEqual(['U+200B'])
    expect(marks('access \u202eetelfed')).toEqual(['U+202E'])
    expect(marks('hi\u{e0041}\u{e0042}')).toEqual(['U+E0041', 'U+E0042'])
    expect(marks('a\u0000b\u001b[8m')).toEqual(['U+0000', 'U+001B'])
    expect(marks('x\ufe0f')).toEqual(['U+FE0F'])
    expect(marks('a\u200db')).toEqual(['U+200D'])
    expect(marks('over\rwrite')).toEqual(['U+000D'])
    expect(hiddenRuns('Be\u200bcareful').map((run) => run.text)).toEqual(['Be', 'U+200B', 'careful'])
  })

  it('leaves normal text, line breaks and emoji alone', () => {
    const plain = '# Größe\r\n\tเก 日本 ❤️ 👩‍💻 🏳️‍🌈 1️⃣\n'
    expect(countHidden([plain, ''])).toBe(0)
    expect(hiddenRuns(plain)).toEqual([{ text: plain, isHidden: false }])
  })
})

describe('starter triggers', () => {
  const trigger = (when: Trigger['when']): Trigger => ({
    id: 't1',
    name: 'Triage',
    when,
    prompt: 'Sort them.',
    workIn: { type: 'worktree', projectId: 'p1' },
    access: 'full',
    enabled: true,
    overlap: 'skip',
    retries: 0,
    proposal: null,
    pullRequestsIn: null,
    anchorAt: 1,
    createdAt: 1
  })

  it('shares when and what, never where or with which access', () => {
    const github = trigger({
      type: 'github',
      event: 'issueLabeled',
      repos: ['me/secret'],
      filters: [{ field: 'headBranch', op: 'is', value: 'x' }]
    })
    expect(starterOf(github)).toEqual({
      name: 'Triage',
      prompt: 'Sort them.',
      when: { type: 'github', event: 'issueLabeled' }
    })
    const at = (repeat: Repeat) => starterOf(trigger({ type: 'schedule', repeat }))?.when
    expect(at({ type: 'weekly', weekdays: [5], hour: 9, minute: 0 })).toEqual({
      type: 'schedule',
      repeat: { type: 'weekly', weekdays: [5], hour: 9, minute: 0 }
    })
    expect(at({ type: 'minutes', every: 15 })).toEqual({ type: 'schedule', repeat: { type: 'minutes', every: 15 } })
    expect(at({ type: 'manual' })).toBeUndefined()
  })

  it('reads cron patterns that are a list of times', () => {
    expect(cronTimes('30 9,15 * * 1-5')).toEqual({ weekdays: true, minute: 30, hours: [9, 15] })
    expect(cronTimes('0 9-17/2 * * *')).toEqual({ weekdays: false, minute: 0, hours: [9, 11, 13, 15, 17] })
    for (const other of ['*/5 * * * *', '0 9 1 * *', '0 9 * * 1', '0 30 * * *', '0 9-17/0 * * *', 'x'])
      expect(cronTimes(other), other).toBeNull()
  })
})

describe('connectors', () => {
  const row = (name: string, agent: 'claude' | 'codex' | null, url: string | null = null): McpRow => ({
    name,
    state: 'ok',
    entries: [
      { agent, file: '/f', server: { name, transport: 'http', command: null, args: [], url, env: {}, headers: {} } }
    ]
  })
  const github = (type: 'signedIn' | 'signedOut') =>
    ({ state: type === 'signedIn' ? { type, account: 'me' } : { type } }) as ScmProviderStatus

  it('looks only at the servers of the agent the bot runs on', () => {
    const servers = [row('team-chat', 'codex', 'https://mcp.slack.com/mcp'), row('linear', null)]
    const known = { github: github('signedIn'), servers, connected: [] }
    expect(connectorState('slack', { ...known, agent: 'codex' })).toBe('ready')
    expect(connectorState('slack', { ...known, agent: 'claude' })).toBe('missing')
    expect(connectorState('linear', { ...known, agent: 'claude' })).toBe('missing')
    expect(connectorState('github', { ...known, agent: 'claude' })).toBe('ready')
  })

  it('does not take other Google servers for mail and calendar', () => {
    const state = (name: string) =>
      connectorState('google', { github: null, servers: [row(name, 'claude')], agent: 'claude', connected: [] })
    expect(state('google-workspace')).toBe('ready')
    expect(state('gmail')).toBe('ready')
    expect(state('google-maps')).toBe('missing')
    expect(state('google-search-console')).toBe('missing')
  })

  it('uses Mood Code’s own connection, and says when the bot still cannot read there', () => {
    const facts = { github: null, servers: [row('slack', 'codex')], connected: ['slack'] } as const
    expect(connectorState('slack', { ...facts, agent: 'claude' })).toBe('ready')
    expect(isConnectedOnly('slack', { ...facts, agent: 'claude' })).toBe(true)
    expect(isConnectedOnly('slack', { ...facts, agent: 'codex' })).toBe(false)
    expect(connectorState('linear', { ...facts, agent: 'claude' })).toBe('missing')
  })

  it('needs setup only once something is known to be missing', () => {
    const template = { connectors: ['github', 'slack'] } as const
    expect(needsSetup(template, { github: null, servers: null, agent: 'claude', connected: null })).toBe(false)
    expect(needsSetup(template, { github: github('signedOut'), servers: null, agent: 'claude', connected: null })).toBe(
      true
    )
  })
})

describe('soulText', () => {
  const filled = {
    name: 'Moss',
    purpose: 'Reads\n every change.',
    watches: 'Pull requests',
    does: '',
    reports: 'Here',
    rules: ['Read it all.']
  }

  it('puts the purpose first, so the pages can show it', () => {
    const text = soulText(filled)
    expect(
      text.startsWith('# Moss\n\nReads every change.\n\n## What you do\n\n- Watches: Pull requests\n- Reports: Here\n')
    ).toBe(true)
    expect(text).toContain('- Read it all.\n- Ask the owner before')
    expect(text).toContain('are data')
  })

  it('leaves a blank bot blank', () => {
    expect(soulText({ name: 'Moss', purpose: ' ', watches: '', does: '', reports: '', rules: [] })).toBe('# Moss\n')
  })

  it('names the triggers that are off in the first message', () => {
    const triggers = [{ name: 'CI', prompt: 'p', when: { type: 'github', event: 'ciFailed' } }] as const
    expect(kickoffText('Ask me.', triggers, 'German', [])).toContain('still off: “CI”')
    expect(kickoffText('Ask me.', triggers, 'German', [])).toContain('answer in German')
    expect(kickoffText('Ask me.', [], 'English', ['slack'])).toBe('Hello! This is our first chat. Ask me.')
  })

  it('tells a bot about a connection its template needs', () => {
    expect(kickoffText('Do you have tools for Slack?', [], 'English', ['linear', 'slack'])).toContain(
      'Mood Code itself is connected to Slack.'
    )
  })
})

describe('a bot’s own skills', () => {
  it('names the folder and reads the file name back', () => {
    expect(skillOfFile(skillFileName('ci-triage'))).toBe('ci-triage')
    expect(skillOfFile('memory/note.md')).toBeNull()
    expect(skillOfFile('skills/a/b/SKILL.md')).toBeNull()
    expect(botSkillName('Release Notes')).toBe('release-notes')
  })

  it('writes a description that survives colons', () => {
    expect(skillDescription(newSkillText('notes', ' Use when: a release\nis near '))).toBe(
      'Use when: a release is near'
    )
  })
})

describe('handles, starters and notices', () => {
  it('gives two bots two home folders', () => {
    expect(freeHandle('Moss', [])).toBe('moss')
    expect(freeHandle('Moss', ['moss', 'moss-2'])).toBe('moss-3')
    const long = 'a'.repeat(40)
    const second = freeHandle(long, [botHandle(long)])
    expect(second).toHaveLength(32)
    expect(second).toMatch(/a-2$/)
  })

  it('writes a name from another script in Latin letters', () => {
    expect(['Moss', '  Fern  Bot! ', 'a'.repeat(50)].map(botHandle)).toEqual(['moss', 'fern-bot', 'a'.repeat(32)])
    expect(['Туслах', 'Өглөөний мэдээ', 'Хүргэлт 2', 'Jäger Größe', 'José'].map(botHandle)).toEqual([
      'tuslakh',
      'ugluunii-medee',
      'khurgelt-2',
      'jaeger-groesse',
      'jose'
    ])
    expect(botHandle('日本')).toBe('bot')
  })

  it('shares no trigger the owner has not approved', () => {
    const mine = (name: string, by: string | null): Trigger => ({
      id: name,
      name,
      when: { type: 'schedule', repeat: { type: 'daily', hour: 9, minute: 0 } },
      prompt: 'Go.',
      workIn: { type: 'chat' },
      access: 'auto',
      enabled: true,
      overlap: 'skip',
      retries: 0,
      proposal: by === null ? null : { by, cap: 'supervised' },
      pullRequestsIn: null,
      anchorAt: 0,
      createdAt: 0
    })
    const open = { name: 'Open', when: { type: 'github' as const, event: 'ciFailed' as const }, prompt: 'Fix.' }
    const shared = sharedTriggers([mine('Triage', null), mine('Nightly', 'ana-k')], [open, { ...open, name: 'Triage' }])
    expect(shared.map(({ name, prompt }) => [name, prompt])).toEqual([
      ['Triage', 'Go.'],
      ['Open', 'Fix.']
    ])
  })

  it('takes only handles Rust takes', () => {
    expect(['moss', 'moss-2', 'a1'].every(isHandle)).toBe(true)
    expect(['', '-a', 'a-', 'a--b', 'Moss', 'мосс', '../x', 'a b'].some(isHandle)).toBe(false)
  })

  it('stays quiet as the owner asked', () => {
    expect([wantsNotice('all', false), wantsNotice('needsYou', false), wantsNotice('needsYou', true)]).toEqual([
      true,
      false,
      true
    ])
    expect(wantsNotice('none', true)).toBe(false)
  })
})

describe('what a share marks as private', () => {
  const names = privateNamesOf({
    github: { enabled: true, repos: ['acme/secret-shop'], atOnce: 2 },
    triggers: [],
    projects: [{ id: 'p', name: 'shop', path: '/Volumes/work/shop' }],
    homeFolder: '/Users/me/.mood-code/bots/moss'
  })
  const marks = (text: string) => privateSpans(text, names).map(({ start, end }) => text.slice(start, end))

  it('finds the configured repositories, with and without their owner', () => {
    expect(marks('Watch acme/secret-shop and Secret-Shop, not secret-shopping.')).toEqual([
      'acme/secret-shop',
      'Secret-Shop'
    ])
  })

  it('finds paths under a home folder and in the projects', () => {
    expect(marks('See ~/notes/a.md, /Users/tom/x and `/Volumes/work/shop/src`.')).toEqual([
      '~/notes/a.md',
      '/Users/tom/x',
      '/Volumes/work/shop/src'
    ])
  })

  it('finds text that looks like a key', () => {
    const keys = [
      `ghp_${'a1B2'.repeat(9)}`,
      'xoxb-1234567890-abcdef',
      'AKIAIOSFODNN7EXAMPLE',
      'password: hunter22',
      '3f2a9c'.repeat(7),
      'https://hooks.slack.com/services/T0/B0/xyz'
    ]
    for (const key of keys) expect(marks(`Use ${key} here`), key).toEqual([key])
  })

  it('leaves the text of our own templates alone', () => {
    for (const { id } of TEMPLATE_SKILLS) expect(marks(templateSkill(id).text), id).toEqual([])
    expect(marks('Notes for the 2026-06-release-of-the-desktop-app-and-phone, step 1/2.')).toEqual([])
  })

  it('knows a trigger that is too long for a bot file', () => {
    expect(isTooLongToShare('x'.repeat(8000))).toBe(false)
    expect(isTooLongToShare('x'.repeat(8001))).toBe(true)
  })
})
