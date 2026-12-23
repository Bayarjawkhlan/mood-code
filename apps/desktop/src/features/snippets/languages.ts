import { LANGUAGE_NAMES } from '@/features/editor/extensions'
import { languageId } from './library'

// Several of CodeMirror's languages are one in VS Code, such as the dialects of SQL; the name most like the id stands.
const byId = new Map<string, string>()
for (const name of LANGUAGE_NAMES) {
  const id = languageId(name)
  if (!byId.has(id) || name.toLowerCase() === id) byId.set(id, name)
}

export const SNIPPET_LANGUAGES = [...byId].map(([id, name]) => ({ id, name }))

export const KNOWN_LANGUAGES: ReadonlySet<string> = new Set(byId.keys())

export const languageName = (id: string) => byId.get(id) ?? id
