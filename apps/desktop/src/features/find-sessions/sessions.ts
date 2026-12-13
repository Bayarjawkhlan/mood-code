import { NO_PROJECT } from '@/features/workspace/constants'
import type { ChatItem, Project, Thread } from '@/features/workspace/types'
import type { CliSource, CliTranscript, FoundSession, ProviderInstance, TranscriptEntry } from '@/lib/ipc'
import { CLI_SOURCE_INFO, CONTEXT_PART_LIMIT, CONTEXT_REPLIES } from './constants'
import type { ProjectPick, SessionKey, TextPart } from './types'

export const sessionKey = (session: Pick<FoundSession, 'source' | 'id'>): SessionKey =>
  `${session.source}:${session.id}`

export const sourceLabel = (source: CliSource) => CLI_SOURCE_INFO[source].label

export const homeShort = (path: string, home: string) =>
  home !== '' && (path === home || path.startsWith(`${home}/`)) ? `~${path.slice(home.length)}` : path

export const matchProject = (cwd: string | null, projects: ReadonlyArray<Project>): Project | null => {
  if (cwd === null) return null
  let best: Project | null = null
  for (const project of projects) {
    if (project.environmentId !== undefined || project.archived) continue
    const root = project.path.endsWith('/') ? project.path.slice(0, -1) : project.path
    const isInside = cwd === root || cwd.startsWith(`${root}/`)
    if (isInside && (best === null || root.length > best.path.length)) best = project
  }
  return best
}

export const pickedProject = (
  session: FoundSession,
  pick: ProjectPick | undefined,
  projects: ReadonlyArray<Project>
): Project | null => {
  if (pick === NO_PROJECT) return null
  const picked = pick === undefined ? undefined : projects.find((project) => project.id === pick)
  return picked ?? matchProject(session.cwd, projects)
}

const queryWords = (query: string) =>
  query
    .toLocaleLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((word) => word !== '')

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

// Mirrors the index: a word matches the start of a word, and a one-letter word only a whole word.
export const highlightParts = (text: string, query: string): Array<TextPart> => {
  const words = queryWords(query)
  if (words.length === 0) return [{ text, isMatch: false }]
  const alternatives = words
    .sort((a, b) => b.length - a.length)
    .map((word) => (word.length === 1 ? `${escapeRegExp(word)}(?![\\p{L}\\p{N}])` : escapeRegExp(word)))
  const pattern = new RegExp(`(?<![\\p{L}\\p{N}])(?:${alternatives.join('|')})`, 'giu')
  const parts: Array<TextPart> = []
  let at = 0
  for (const match of text.matchAll(pattern)) {
    if (match.index > at) parts.push({ text: text.slice(at, match.index), isMatch: false })
    parts.push({ text: match[0], isMatch: true })
    at = match.index + match[0].length
  }
  if (at < text.length) parts.push({ text: text.slice(at), isMatch: false })
  return parts
}

export const hasMatch = (parts: ReadonlyArray<TextPart>) => parts.some((part) => part.isMatch)

// The index marks matches with \u0002 … \u0003.
export const snippetParts = (snippet: string): Array<TextPart> =>
  snippet
    .split('\u0002')
    .flatMap((piece, index) => {
      if (index === 0) return [{ text: piece, isMatch: false }]
      const [match = '', rest = ''] = piece.split('\u0003')
      return [
        { text: match, isMatch: true },
        { text: rest, isMatch: false }
      ]
    })
    .filter((part) => part.text !== '')

// Mood Code's own threads drive the same CLIs; their sessions are not "found". A resumed import keeps its
// session id and stays listed, so it can show as imported.
export const ownSessionIds = (threads: ReadonlyArray<Thread>) =>
  threads.flatMap((thread) =>
    thread.externalId === null || (thread.imported?.resumed && thread.imported.sessionId === thread.externalId)
      ? []
      : [thread.externalId]
  )

export const importedThreadOf = (threads: ReadonlyArray<Thread>, session: Pick<FoundSession, 'source' | 'id'>) =>
  threads.find((thread) => thread.imported?.source === session.source && thread.imported.sessionId === session.id)

export const transcriptItems = (entries: ReadonlyArray<TranscriptEntry>): Array<ChatItem> =>
  entries.map((entry): ChatItem => {
    switch (entry.type) {
      case 'prompt':
        return {
          id: crypto.randomUUID(),
          kind: 'user',
          text: entry.text,
          images: [],
          messageId: null,
          fileSnapshot: { kind: 'none' },
          ...(entry.at !== null && { sentAt: entry.at }),
          imported: true
        }
      case 'reply':
        return { id: crypto.randomUUID(), kind: 'assistant', text: entry.text }
      case 'tool':
        // An empty output, not null: null marks a call still running.
        return {
          id: crypto.randomUUID(),
          kind: 'tool',
          toolId: null,
          name: entry.name,
          detail: entry.detail,
          output: '',
          isError: false
        }
    }
  })

const clip = (text: string) => (text.length > CONTEXT_PART_LIMIT ? `${text.slice(0, CONTEXT_PART_LIMIT)}…` : text)

// Sent to the agent, so English like every prompt Mood Code writes.
export const importContext = (transcript: CliTranscript) => {
  const label = sourceLabel(transcript.source)
  const folder = transcript.cwd ?? 'an unknown folder'
  const prompts = transcript.entries.flatMap((entry) => (entry.type === 'prompt' ? [entry.text] : []))
  const replies = transcript.entries
    .flatMap((entry) => (entry.type === 'reply' ? [entry.text] : []))
    .slice(-CONTEXT_REPLIES)
  const lines = [
    `This thread continues an earlier ${label} session in ${folder}, imported into Mood Code. You do not have that session, so here is what you need from it.`,
    '',
    "## The user's prompts, in order"
  ]
  prompts.forEach((prompt, index) => lines.push('', `### Prompt ${index + 1}`, '', clip(prompt)))
  if (replies.length > 0) {
    lines.push('', '## The last replies')
    for (const reply of replies) lines.push('', clip(reply))
  }
  return lines.join('\n')
}

export const accountFor = (
  agent: ProviderInstance['kind'],
  configDir: string | null,
  instances: ReadonlyArray<ProviderInstance>
) =>
  instances.find(
    (instance) => instance.kind === agent && instance.enabled && (instance.configDir ?? null) === configDir
  ) ?? null

// Resuming reads the session from the CLI's own folder, so it needs the account the session was written in and
// the folder it ran in.
export const canResumeHere = (transcript: CliTranscript, instances: ReadonlyArray<ProviderInstance>) => {
  const agent = CLI_SOURCE_INFO[transcript.source].agent
  return (
    agent !== null &&
    transcript.canResume &&
    transcript.cwd !== null &&
    transcript.cwdExists &&
    accountFor(agent, transcript.configDir, instances) !== null
  )
}
