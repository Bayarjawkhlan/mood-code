import { isRemotePath } from '@/features/environments/mirror'
import { useSettings } from '@/features/settings/store'
import { ipc } from '@/lib/ipc'
import type { EditorConfig } from '@/lib/ipc'

const configs = new Map<string, EditorConfig>()

export const isRulesFile = (path: string) => path.endsWith('/.editorconfig')

export const readRules = async (path: string) => {
  if (isRemotePath(path)) return
  try {
    configs.set(path, await ipc.editorConfig(path))
  } catch (error) {
    console.error('Could not read the .editorconfig', error)
  }
}

export const rulesOf = (path: string) => configs.get(path) ?? null

export const tidyRulesOf = (path: string) => {
  const config = rulesOf(path)
  const { trimTrailingSpaces, finalNewline } = useSettings.getState()
  // Two spaces at the end of a line are a line break in Markdown.
  const isMarkdown = /\.(?:md|mdx|markdown)$/i.test(path)
  return {
    trimTrailingSpaces: config?.trimTrailingSpaces ?? (trimTrailingSpaces && !isMarkdown),
    finalNewline: config?.finalNewline ?? finalNewline
  }
}
