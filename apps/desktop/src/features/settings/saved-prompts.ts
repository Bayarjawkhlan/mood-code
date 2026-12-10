export type LegacySavedPrompt = {
  name: string
  kind: 'prompt' | 'command'
  // null is every project.
  projectId: string | null
  text: string
}

export type SavedPromptsLabels = {
  title: string
  intro: string
  prompt: string
  command: string
  kind: string
  scope: string
  allProjects: string
  // For a project that no longer exists.
  unknownProject: string
  unreadable: string
}

const parseSavedPrompt = (raw: unknown): LegacySavedPrompt | null => {
  if (typeof raw !== 'object' || raw === null) return null
  const { name, kind, projectId, text } = raw as Record<string, unknown>
  if (typeof name !== 'string' || typeof text !== 'string') return null
  return {
    name,
    kind: kind === 'command' ? 'command' : 'prompt',
    projectId: typeof projectId === 'string' ? projectId : null,
    text
  }
}

export const parseLegacySavedPrompts = (raw: unknown): Array<LegacySavedPrompt> =>
  Array.isArray(raw) ? raw.map(parseSavedPrompt).filter((item): item is LegacySavedPrompt => item !== null) : []

export const unreadableSavedPrompts = (raw: unknown): Array<unknown> => {
  if (raw === undefined || raw === null) return []
  if (!Array.isArray(raw)) return [raw]
  return raw.filter((item: unknown) => item !== null && parseSavedPrompt(item) === null)
}

// A fence one backtick longer than any run in the text, so a prompt holding code blocks stays whole.
const fenceFor = (text: string) => {
  const longest = Math.max(0, ...Array.from(text.matchAll(/`+/g), (match) => match[0].length))
  return '`'.repeat(Math.max(3, longest + 1))
}

const unreadableSection = (unreadable: ReadonlyArray<unknown>, heading: string) => {
  if (unreadable.length === 0) return []
  const blocks = unreadable.map((item) => {
    const json = JSON.stringify(item, null, 2)
    const fence = fenceFor(json)
    return [`${fence}json`, json, fence].join('\n')
  })
  return [[`## ${heading}`, '', blocks.join('\n\n')].join('\n')]
}

export const savedPromptsMarkdown = (
  prompts: ReadonlyArray<LegacySavedPrompt>,
  projectName: (projectId: string) => string | null,
  labels: SavedPromptsLabels,
  unreadable: ReadonlyArray<unknown> = []
) => {
  const sections = prompts.map((prompt) => {
    const scope =
      prompt.projectId === null ? labels.allProjects : (projectName(prompt.projectId) ?? labels.unknownProject)
    const fence = fenceFor(prompt.text)
    const heading = prompt.name.trim() || '—'
    return [
      `## ${heading}`,
      '',
      `- ${labels.kind}: ${prompt.kind === 'command' ? labels.command : labels.prompt}`,
      `- ${labels.scope}: ${scope}`,
      '',
      `${fence}text`,
      prompt.text,
      fence
    ].join('\n')
  })
  const all = [...sections, ...unreadableSection(unreadable, labels.unreadable)]
  return [`# ${labels.title}`, '', labels.intro, '', all.join('\n\n'), ''].join('\n')
}
