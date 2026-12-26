import { t } from '@lingui/core/macro'
import { open, save } from '@tauri-apps/plugin-dialog'
import { useEffect, useMemo, useState } from 'react'
import { toast } from 'sonner'
import { useConnections } from '@/features/connections/store'
import { useSourceControl } from '@/features/source-control/store'
import { sendPrompt } from '@/features/threads/utils'
import { i18n } from '@/lib/i18n'
import { ipc } from '@/lib/ipc'
import type { AgentKind, Bot, BotContents, BotPackage, BotSettings, FoundPackage, McpRow, NamedText } from '@/lib/ipc'
import { ensureBotChat } from './chat-threads'
import { FACE_PICTURE_PX, PACKAGE_EXTENSION } from './constants'
import { faceOf } from './faces'
import { botHandle } from './handles'
import { kickoffText } from './soul'
import { useBots } from './store'
import { applyBotSettings, createBot } from './utils'

export const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error))

const answerLanguage = () => (i18n.locale === 'de' ? 'German' : 'English')

// `kickoff` null opens a quiet chat: a bot from a stranger's file must not start working by itself.
export const createAndGreet = async (settings: BotSettings, contents: BotContents, kickoff: string | null) => {
  const bot = await createBot(settings, contents)
  if (bot && kickoff !== null) {
    sendPrompt(ensureBotChat(bot), {
      text: kickoffText(
        kickoff,
        contents.triggers,
        answerLanguage(),
        (useConnections.getState().statuses ?? []).map(({ service }) => service)
      ),
      images: [],
      by: 'owner'
    })
  }
  return bot
}

const settingsOf = (bot: Bot): Omit<BotSettings, 'handle'> => ({
  name: bot.name,
  instanceId: bot.instanceId,
  model: bot.model,
  homeFolder: bot.homeFolder,
  projects: bot.projects,
  accessOwner: bot.accessOwner,
  accessOthersMax: bot.accessOthersMax,
  // Written out, so a bot whose face came from its name keeps it when the name changes.
  face: faceOf(bot),
  lookAround: bot.lookAround,
  notify: bot.notify,
  commitsWork: bot.commitsWork
})

let saving: Promise<unknown> = Promise.resolve()

// Rust takes all settings at once, so two quick changes go one after the other or the first would be lost.
export const applyBotChange = (botId: string, patch: Partial<Omit<BotSettings, 'handle'>>) => {
  const next = saving.then(() => {
    const bot = useBots.getState().bots.find((item) => item.id === botId)
    if (!bot) return null
    const settings = { ...settingsOf(bot), ...patch }
    // Rust takes the handle only together with a new name.
    return applyBotSettings(botId, { ...settings, handle: botHandle(settings.name) })
  })
  saving = next.catch(() => null)
  return next
}

export const changeBot = (botId: string, patch: Partial<Omit<BotSettings, 'handle'>>) =>
  applyBotChange(botId, patch).catch((error: unknown) => {
    toast.error(t`Could not save the bot`, { description: errorText(error) })
    return null
  })

export const useConnectorFacts = (agent: AgentKind | null) => {
  const github = useSourceControl((state) => state.providers.github ?? null)
  const setProvider = useSourceControl((state) => state.setProvider)

  const statuses = useConnections((state) => state.statuses)

  const [servers, setServers] = useState<Array<McpRow> | null>(null)

  useEffect(() => {
    let isCurrent = true
    ipc
      .scmProviderStatus('github')
      .then(setProvider)
      .catch((error: unknown) => console.error('Could not check the GitHub sign-in', error))
    ipc
      .hubMcpList()
      .then((rows) => {
        if (isCurrent) setServers(rows)
      })
      .catch((error: unknown) => console.error('Could not list the MCP servers', error))
    return () => {
      isCurrent = false
    }
  }, [setProvider])

  return {
    github,
    servers,
    agent,
    connected: useMemo(() => statuses?.map(({ service }) => service) ?? null, [statuses])
  }
}

export const pictureFrom = async (file: Blob) => {
  const bitmap = await createImageBitmap(file)
  const canvas = document.createElement('canvas')
  canvas.width = FACE_PICTURE_PX
  canvas.height = FACE_PICTURE_PX
  const context = canvas.getContext('2d')
  if (!context) throw new Error('No 2D canvas')
  const side = Math.min(bitmap.width, bitmap.height)
  const left = (bitmap.width - side) / 2
  const top = (bitmap.height - side) / 2
  context.drawImage(bitmap, left, top, side, side, 0, 0, FACE_PICTURE_PX, FACE_PICTURE_PX)
  bitmap.close()
  return canvas.toDataURL('image/png')
}

export const fetchPackage = (link: string): Promise<FoundPackage> => ipc.botsPackageFetch(link)

export const pickPackage = async (): Promise<FoundPackage | null> => {
  const path = await open({
    multiple: false,
    title: t`Open a bot file`,
    filters: [{ name: t`Mood Code bot`, extensions: ['json'] }]
  })
  return typeof path === 'string' ? ipc.botsPackageRead(path) : null
}

export const writePackage = async (bot: Bot, shared: BotPackage) => {
  const name = bot.name
  try {
    const path = await save({ defaultPath: `${bot.handle}${PACKAGE_EXTENSION}`, title: t`Export ${name}` })
    if (path === null) return false
    await ipc.botsPackageWrite(shared, path)
    toast.success(t`Exported ${name}`)
    return true
  } catch (error) {
    toast.error(t`Could not export ${name}`, { description: errorText(error) })
    return false
  }
}

export const addSkill = async (botId: string, skill: NamedText) => {
  try {
    await ipc.botsSkillAdd(botId, skill)
    return true
  } catch (error) {
    toast.error(t`Could not add the skill`, { description: errorText(error) })
    return false
  }
}

export const removeSkill = async (botId: string, name: string) => {
  try {
    await ipc.botsSkillRemove(botId, name)
    return true
  } catch (error) {
    toast.error(t`Could not remove the skill`, { description: errorText(error) })
    return false
  }
}
