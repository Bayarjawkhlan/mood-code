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

// A fence one backtick longer than any run in the text, so a prompt holding code blocks stays whole.
const fenceFor = (text: string) => {
  const longest = Math.max(0, ...Array.from(text.matchAll(/`+/g), (match) => match[0].length))
  return '`'.repeat(Math.max(3, longest + 1))
}

export const savedPromptsMarkdown = (
  prompts: ReadonlyArray<LegacySavedPrompt>,
  projectName: (projectId: string) => string | null,
  labels: SavedPromptsLabels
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
  return [`# ${labels.title}`, '', labels.intro, '', sections.join('\n\n'), ''].join('\n')
}
