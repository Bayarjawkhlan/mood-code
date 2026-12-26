import type { ComposerCommandView, FileMatch, QueuedPromptView } from '@mood-code/protocol'
import type { ComposerCommand } from '@/features/composer/types'
import { attachmentMention, commandName } from '@/features/composer/utils'
import { rankedFiles } from '@/features/navigation/go-to'
import { AUTOMATE_ENTRY, JOB_ENTRY, SIDE_QUESTION_COMMAND } from '@/features/threads/constants'
import type { QueuedPrompt } from '@/features/workspace/types'
import { translate } from '@/lib/i18n'
import { clipBytes } from './clip'
import { MESSAGE_TEXT_MAX_BYTES } from './constants'

// Commands that change the access level or the model in any agent CLI, or the settings both are read from. They stay
// refused when a CLI lists them: a phone changes both only with `setThreadChoice`, which asks for Face ID first.
const REFUSED = new Set([
  'model',
  'models',
  'permissions',
  'permission',
  'allowed-tools',
  'tools',
  'approvals',
  'approval-mode',
  'sandbox',
  'setup-default-sandbox',
  'sandbox-add-read-dir',
  'add-dir',
  'directory',
  'trust',
  'trust-all',
  'allow-all',
  'allow-all-tools',
  'reset-allowed-tools',
  'yolo',
  'afk',
  'auto',
  'auto-run',
  'always-approve',
  'fewer-permission-prompts',
  'less-permission-prompts',
  'mode',
  'plan',
  'effort',
  'thinking',
  'reasoning',
  'fast',
  'max-mode',
  'advisor',
  'config',
  'settings',
  'update-config',
  'policies'
])

// The phone has its own screens for these two.
const OWN_SCREENS = new Set([AUTOMATE_ENTRY.name, JOB_ENTRY.name])

const LEADING = /^[\s\p{C}]*\/([^\s\p{C}]*)/u

// Null when the text does not start with a slash. Characters nobody sees count as spaces: a CLI may trim them.
export const slashName = (text: string) => LEADING.exec(text)?.[1] ?? null

const HIDDEN_AROUND_NAME = /^[\s\p{C}]*(\/[^\s\p{C}]*)((?:(?!\s)\p{C})*)/u

// `submitPrompt` and the CLIs look for the slash at the very start and for white space after the name.
export const plainSlash = (text: string) =>
  text.replace(HIDDEN_AROUND_NAME, (_all, command: string, hidden: string) => (hidden === '' ? command : `${command} `))

export const phoneEntries = (entries: ReadonlyArray<ComposerCommand>) => {
  const seen = new Set<string>()
  return entries.filter((entry) => {
    const name = commandName(entry)
    if (name === '' || slashName(`/${name}`) !== name) return false
    if (OWN_SCREENS.has(name) || REFUSED.has(name.toLowerCase())) return false
    if (seen.has(name)) return false
    seen.add(name)
    return true
  })
}

export const toCommandViews = (
  entries: ReadonlyArray<ComposerCommand>,
  skillNames: ReadonlySet<string>
): Array<ComposerCommandView> =>
  phoneEntries(entries).map((entry) => {
    const name = commandName(entry)
    return {
      name,
      description: entry.description === undefined ? '' : translate(entry.description),
      kind: skillNames.has(name) ? 'skill' : 'command',
      argumentHint: entry.argumentHint === undefined || entry.argumentHint === '' ? null : entry.argumentHint,
      ...(entry.insert && { inserts: true })
    }
  })

type SlashProblem = { isUnknown: boolean; message: string }

export const refusedSlash = (text: string) => {
  const name = slashName(text)
  return name !== null && REFUSED.has(name.toLowerCase())
    ? `/${name} is not available from a phone. Change the model and the access level in their own menus.`
    : null
}

const refused = (message: string): SlashProblem => ({ isUnknown: false, message })

export const slashProblem = (text: string, entries: ReadonlyArray<ComposerCommand>): SlashProblem | null => {
  const name = slashName(text)
  if (name === null) return null
  const refusal = refusedSlash(text)
  if (refusal !== null) return refused(refusal)
  const entry = phoneEntries(entries).find((candidate) => commandName(candidate) === name)
  if (!entry) return { isUnknown: true, message: `/${name} is not a command here.` }
  if (entry.insert) return refused(`/${name} puts its text in the message instead of being sent.`)
  if (name === SIDE_QUESTION_COMMAND && text.trim() === `/${name}`) return refused(`Type a question after /${name}.`)
  return null
}

const foldersOf = (files: ReadonlyArray<string>) => {
  const folders = new Set<string>()
  for (const file of files) {
    for (let at = file.lastIndexOf('/'); at > 0; at = file.lastIndexOf('/', at - 1)) {
      const folder = file.slice(0, at)
      if (folders.has(folder)) break
      folders.add(folder)
    }
  }
  return folders
}

export const matchFiles = (files: ReadonlyArray<string>, query: string, limit: number) => {
  const folders = foldersOf(files)
  const found = rankedFiles([...folders, ...files], [], query, limit + 1)
  return {
    hasMore: found.length > limit,
    files: found.slice(0, limit).map((path): FileMatch => {
      const isDir = folders.has(path)
      const name = path.slice(path.lastIndexOf('/') + 1)
      return {
        path,
        kind: isDir ? 'directory' : 'file',
        mention: attachmentMention({ path: `/${path}`, name, isDir, size: 0 }, '/')
      }
    })
  }
}

export const toQueueViews = (queue: ReadonlyArray<QueuedPrompt>): Array<QueuedPromptView> =>
  queue.map((item) => {
    const { text, truncated } = clipBytes(item.text, MESSAGE_TEXT_MAX_BYTES)
    return { id: item.id, text, ...(truncated && { textTruncated: true }), imageCount: item.images.length }
  })
