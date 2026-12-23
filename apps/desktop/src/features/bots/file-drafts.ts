import { t } from '@lingui/core/macro'
import { open } from '@tauri-apps/plugin-dialog'
import { toast } from 'sonner'
import { ipc } from '@/lib/ipc'
import type { Bot } from '@/lib/ipc'
import { errorText } from './setup'
import { skillOfFile } from './skills'
import { useBots } from './store'
import { loadBots } from './utils'

const draftOf = (botId: string, name: string) => useBots.getState().fileDrafts[botId]?.[name] ?? null

// `disk` is the file as it was read last; text that is the same again is no draft.
export const keepFileDraft = (botId: string, name: string, disk: string, text: string) =>
  useBots
    .getState()
    .setFileDraft(botId, name, text === disk ? null : { base: draftOf(botId, name)?.base ?? disk, text })

// Gives the text that was written. What was typed while it was being written stays a draft on top of it.
export const saveFileDraft = async (botId: string, name: string, force: boolean) => {
  const draft = draftOf(botId, name)
  if (!draft) return null
  await ipc.botsWriteFile(botId, name, draft.text, force ? null : draft.base)
  const text = draftOf(botId, name)?.text ?? draft.text
  useBots.getState().setFileDraft(botId, name, text === draft.text ? null : { base: draft.text, text })
  return draft.text
}

const restore = async (bot: Bot, from: string | null) => {
  try {
    await ipc.botsFolderRestore(bot.id, from)
  } catch (error) {
    toast.error(from === null ? t`Could not make a new folder` : t`Could not move the folder back`, {
      description: errorText(error)
    })
    return false
  } finally {
    await loadBots()
  }
  const name = bot.name
  toast.success(from === null ? t`${name} has a new folder` : t`${name}’s folder is back`)
  return true
}

export const findBotFolder = async (bot: Bot) => {
  const name = bot.name
  const from = await open({ directory: true, multiple: false, title: t`Where is ${name}’s folder now?` })
  if (typeof from === 'string') await restore(bot, from)
}

export const makeBotFolder = async (bot: Bot) => {
  if (!(await restore(bot, null))) return
  // The new files are nobody's work, so an unsaved edit goes on from them instead of asking to overwrite.
  for (const [name, { text }] of Object.entries(useBots.getState().fileDrafts[bot.id] ?? {})) {
    if (skillOfFile(name) !== null) continue
    const base = await ipc.botsReadFile(bot.id, name)
    useBots.getState().setFileDraft(bot.id, name, { base, text })
  }
}
