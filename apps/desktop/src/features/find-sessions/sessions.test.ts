import { describe, expect, it } from 'vitest'
import { NO_PROJECT } from '@/features/workspace/constants'
import type { Project, ProjectId, Thread } from '@/features/workspace/types'
import type { CliTranscript, FoundSession, ProviderInstance } from '@/lib/ipc'
import {
  canResumeHere,
  highlightParts,
  importContext,
  importedThreadOf,
  matchProject,
  ownSessionIds,
  pickedProject,
  snippetParts,
  transcriptItems
} from './sessions'

const project = (id: string, path: string, extra: Partial<Project> = {}): Project => ({
  id: id as ProjectId,
  name: id,
  path,
  image: null,
  imageCheckedAt: null,
  pinned: false,
  lastUsedAt: null,
  ...extra
})

const session = (extra: Partial<FoundSession> = {}): FoundSession => ({
  source: 'claude',
  id: 's1',
  title: 'Add a rate limit',
  firstPrompt: 'Add a rate limit',
  cwd: '/Users/me/projects/cors',
  cwdExists: true,
  branch: 'main',
  model: 'opus',
  turns: 2,
  startedAt: 1,
  updatedAt: 2,
  configDir: null,
  canResume: true,
  snippet: null,
  ...extra
})

const thread = (id: string, extra: Partial<Thread> = {}) => ({ id, externalId: null, ...extra }) as Thread

const instance = (kind: ProviderInstance['kind'], configDir: string | null, enabled = true) =>
  ({ id: `${kind}:${configDir ?? 'default'}`, kind, configDir, enabled }) as ProviderInstance

const transcript = (extra: Partial<CliTranscript> = {}): CliTranscript => ({
  source: 'claude',
  id: 's1',
  title: null,
  cwd: '/Users/me/projects/cors',
  cwdExists: true,
  branch: null,
  model: null,
  startedAt: null,
  updatedAt: null,
  turns: 1,
  configDir: null,
  canResume: true,
  entries: [
    { type: 'prompt', text: 'Add a rate limit', at: 10 },
    { type: 'tool', name: 'Read', detail: 'lib/index.js' },
    { type: 'reply', text: 'Done.' }
  ],
  truncated: false,
  ...extra
})

describe('matchProject', () => {
  const projects = [
    project('home', '/Users/me'),
    project('cors', '/Users/me/projects/cors'),
    project('old', '/Users/me/projects/old', { archived: true }),
    project('remote', '/Users/me/projects/remote', { environmentId: 'mini' })
  ]

  it('picks the deepest project whose folder holds the session folder', () => {
    expect(matchProject('/Users/me/projects/cors/packages/a', projects)?.id).toBe('cors')
    expect(matchProject('/Users/me/projects/cors', projects)?.id).toBe('cors')
    expect(matchProject('/Users/me/notes', projects)?.id).toBe('home')
  })

  it('does not match a folder that only shares a prefix', () => {
    expect(matchProject('/Users/me/projects/cors-v2', [projects[1] as Project])).toBeNull()
  })

  it('skips archived and remote projects and sessions without a folder', () => {
    expect(matchProject('/Users/me/projects/old/src', projects)?.id).toBe('home')
    expect(matchProject('/Users/me/projects/remote', projects)?.id).toBe('home')
    expect(matchProject(null, projects)).toBeNull()
  })
})

describe('pickedProject', () => {
  const projects = [project('cors', '/Users/me/projects/cors'), project('other', '/tmp/other')]

  it('defaults to the folder match, and a pick overrides it', () => {
    expect(pickedProject(session(), undefined, projects)?.id).toBe('cors')
    expect(pickedProject(session(), 'other' as ProjectId, projects)?.id).toBe('other')
    expect(pickedProject(session(), NO_PROJECT, projects)).toBeNull()
  })

  it('falls back to the folder match when the picked project is gone', () => {
    expect(pickedProject(session(), 'gone' as ProjectId, projects)?.id).toBe('cors')
  })
})

describe('highlightParts', () => {
  it('marks every query word at the start of a word, ignoring case', () => {
    expect(highlightParts('Rate limiting with express-rate-limit', 'rate limit')).toEqual([
      { text: 'Rate', isMatch: true },
      { text: ' ', isMatch: false },
      { text: 'limit', isMatch: true },
      { text: 'ing with express-', isMatch: false },
      { text: 'rate', isMatch: true },
      { text: '-', isMatch: false },
      { text: 'limit', isMatch: true }
    ])
  })

  it('does not mark the middle of a word, and one letter only as a whole word', () => {
    expect(highlightParts('delimit a', 'limit a')).toEqual([
      { text: 'delimit ', isMatch: false },
      { text: 'a', isMatch: true }
    ])
  })

  it('treats regular expression characters as text', () => {
    expect(highlightParts('a (b) c', '(b')).toEqual([
      { text: 'a (', isMatch: false },
      { text: 'b', isMatch: true },
      { text: ') c', isMatch: false }
    ])
  })
})

describe('snippetParts', () => {
  it('splits the index markers into matches', () => {
    expect(snippetParts('…used a \u0002queue\u0003 here')).toEqual([
      { text: '…used a ', isMatch: false },
      { text: 'queue', isMatch: true },
      { text: ' here', isMatch: false }
    ])
  })
})

describe('ownSessionIds', () => {
  it("lists Mood Code's sessions but not a resumed import's", () => {
    const threads = [
      thread('a', { externalId: 'mine' }),
      thread('b'),
      thread('c', {
        externalId: 'found',
        imported: { source: 'claude', sessionId: 'found', resumed: true, importedAt: 0 }
      }),
      thread('d', {
        externalId: 'new-session',
        imported: { source: 'codex', sessionId: 'found-2', resumed: false, importedAt: 0 }
      })
    ]
    expect(ownSessionIds(threads)).toEqual(['mine', 'new-session'])
  })
})

describe('importedThreadOf', () => {
  it('finds the thread a session was imported into, so a second import opens it', () => {
    const threads = [
      thread('a', { imported: { source: 'codex', sessionId: 's1', resumed: true, importedAt: 0 } }),
      thread('b', { imported: { source: 'claude', sessionId: 's1', resumed: false, importedAt: 0 } })
    ]
    expect(importedThreadOf(threads, session())?.id).toBe('b')
    expect(importedThreadOf(threads, session({ id: 's2' }))).toBeUndefined()
  })
})

describe('transcriptItems', () => {
  it('turns entries into finished history items', () => {
    const items = transcriptItems(transcript().entries)
    expect(items.map((item) => item.kind)).toEqual(['user', 'tool', 'assistant'])
    expect(items[0]).toMatchObject({ text: 'Add a rate limit', messageId: null, sentAt: 10, imported: true })
    expect(items[1]).toMatchObject({ name: 'Read', detail: 'lib/index.js', output: '' })
  })
})

describe('canResumeHere', () => {
  const instances = [
    instance('claude', null),
    instance('claude', '/Users/me/.claude-work'),
    instance('codex', null, false)
  ]

  it('needs a resumable CLI, the original folder and the account the session was written in', () => {
    expect(canResumeHere(transcript(), instances)).toBe(true)
    expect(canResumeHere(transcript({ configDir: '/Users/me/.claude-work' }), instances)).toBe(true)
    expect(canResumeHere(transcript({ configDir: '/Users/me/.claude-gone' }), instances)).toBe(false)
    expect(canResumeHere(transcript({ cwdExists: false }), instances)).toBe(false)
    expect(canResumeHere(transcript({ source: 'codex' }), instances)).toBe(false)
    expect(canResumeHere(transcript({ source: 'cursor', canResume: false }), instances)).toBe(false)
  })
})

describe('importContext', () => {
  it('names the CLI and folder and carries every prompt', () => {
    const text = importContext(transcript())
    expect(text).toContain('Claude Code session in /Users/me/projects/cors')
    expect(text).toContain('### Prompt 1\n\nAdd a rate limit')
    expect(text).toContain('## The last replies\n\nDone.')
  })
})
