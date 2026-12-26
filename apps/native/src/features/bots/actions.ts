import { Alert } from 'react-native'

import { msg } from '@lingui/core/macro'
import type { BotSuggestionView, BotTriggerView, BotView } from '@mood-code/protocol'
import { withHiddenNamed } from '@mood-code/protocol/hidden'
import * as Haptics from 'expo-haptics'

import { errorMessage, request } from '@/connection/session'
import { loadBotHome, loadDetail } from '@/connection/sync'
import { accessLabel, placeLabel } from '@/features/bots/labels'
import { homeChatOf } from '@/features/bots/utils'
import { confirmFullAccess } from '@/features/security/confirm-full-access'
import { askFirst } from '@/lib/ask-first'
import { openThread } from '@/lib/open-thread'
import { type Translate, i18n } from '@/locales/i18n'
import { showToast } from '@/stores/alerts'
import { patchBot, patchBotHome } from '@/stores/bots'
import { placeText } from '@/stores/drafts'
import { useThreads } from '@/stores/threads'

const PROMPT_PREVIEW_CHARS = 240

const t: Translate = (descriptor) => i18n._(descriptor)

async function attempt(title: string, action: () => Promise<unknown>) {
  try {
    await action()
    return true
  } catch (error) {
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error)
    Alert.alert(title, errorMessage(error))
    return false
  }
}

// A chat nobody has written in is not sent to phones, so the thread screen would open without knowing whose it is.
async function openChat(threadId: string) {
  if (!useThreads.getState().threads[threadId]) await loadDetail(threadId)
  openThread(threadId)
}

export async function messageBot(botId: string) {
  const home = homeChatOf(useThreads.getState().threads, botId)
  if (home) return openThread(home.id)
  await attempt(i18n._(msg`Could not open the chat`), async () => {
    const { threadId } = await request({ type: 'openBotChat', botId, kind: 'home' })
    await openChat(threadId)
  })
}

export async function newBotChat(botId: string) {
  await attempt(i18n._(msg`Could not start a chat`), async () => {
    const { threadId } = await request({ type: 'openBotChat', botId, kind: 'new' })
    await openChat(threadId)
  })
}

export async function lookAround({ id, name }: BotView) {
  const started = await attempt(i18n._(msg`Can’t look around now`), () => request({ type: 'lookAroundNow', botId: id }))
  if (started) showToast('success', name, i18n._(msg`Looking around. What it suggests shows on its page.`))
}

export async function setPaused(bot: BotView, paused: boolean) {
  void Haptics.selectionAsync()
  patchBot(bot.id, { paused })
  const done = await attempt(i18n._(msg`Could not change the bot`), () =>
    request({ type: 'setBotPaused', botId: bot.id, paused })
  )
  if (!done) patchBot(bot.id, { paused: bot.paused })
}

export async function setMuted(bot: BotView, muted: boolean) {
  void Haptics.selectionAsync()
  patchBot(bot.id, { muted })
  const done = await attempt(i18n._(msg`Could not change the bot`), () =>
    request({ type: 'setBotMuted', botId: bot.id, muted })
  )
  if (!done) patchBot(bot.id, { muted: bot.muted })
}

export async function setBotUnread(bot: BotView, unread: boolean) {
  void Haptics.selectionAsync()
  patchBot(bot.id, { unread })
  const done = await attempt(i18n._(msg`Could not change the bot`), () =>
    request({ type: 'markBotUnread', botId: bot.id, unread })
  )
  if (!done) patchBot(bot.id, { unread: bot.unread })
}

const withoutSuggestion = (botId: string, suggestionId: string) =>
  patchBotHome(botId, (home) => ({
    ...home,
    suggestions: home.suggestions.filter((suggestion) => suggestion.id !== suggestionId)
  }))

export async function startSuggestion(botId: string, { id }: BotSuggestionView) {
  const done = await attempt(i18n._(msg`Could not start it`), async () => {
    const { threadId, text } = await request({ type: 'startBotSuggestion', botId, suggestionId: id })
    placeText(threadId, text)
    withoutSuggestion(botId, id)
    await openChat(threadId)
  })
  if (!done) void loadBotHome(botId)
}

export async function dismissSuggestion(botId: string, { id }: BotSuggestionView) {
  void Haptics.selectionAsync()
  withoutSuggestion(botId, id)
  const done = await attempt(i18n._(msg`Could not dismiss it`), () =>
    request({ type: 'dismissBotSuggestion', botId, suggestionId: id })
  )
  if (!done) void loadBotHome(botId)
}

function howItRuns(trigger: BotTriggerView) {
  const when = withHiddenNamed(trigger.when)
  const place = withHiddenNamed(placeLabel(t, trigger.worksIn))
  const access = accessLabel(t, trigger.access)
  const facts = i18n._(msg`When: ${when}\nWorks in: ${place}\nAccess: ${access}`)
  const repo = trigger.pullRequestsIn && withHiddenNamed(trigger.pullRequestsIn)
  return repo ? `${facts}\n${i18n._(msg`Opens a draft pull request in ${repo}`)}` : facts
}

function promptPreview(trigger: BotTriggerView) {
  const short = withHiddenNamed(trigger.prompt).replace(/\s+/g, ' ').trim()
  return short.length > PROMPT_PREVIEW_CHARS ? `${short.slice(0, PROMPT_PREVIEW_CHARS)}…` : short
}

export async function setTriggerEnabled(botId: string, trigger: BotTriggerView, enabled: boolean) {
  const name = withHiddenNamed(trigger.name)
  if (enabled) {
    const title = i18n._(msg`Turn on “${name}”?`)
    const message = `${howItRuns(trigger)}\n\n${promptPreview(trigger)}`
    const isAllowed =
      trigger.access === 'full'
        ? await confirmFullAccess(title, message, i18n._(msg`Turn on with Full access`))
        : await askFirst({ title, message, yes: i18n._(msg`Turn on`) })
    if (!isAllowed) return
  }
  const done = await attempt(i18n._(msg`Could not change the trigger`), () =>
    request({ type: 'setBotTriggerEnabled', botId, triggerId: trigger.id, enabled })
  )
  if (done)
    patchBotHome(botId, (home) => ({
      ...home,
      triggers: home.triggers.map((candidate) =>
        candidate.id === trigger.id ? { ...candidate, enabled, nextRunAt: null } : candidate
      )
    }))
  else await loadBotHome(botId)
}

const withoutTrigger = (botId: string, triggerId: string) =>
  patchBotHome(botId, (home) => ({
    ...home,
    triggers: home.triggers.filter((trigger) => trigger.id !== triggerId)
  }))

// `trigger` is the one on screen: its fingerprint tells the desktop which text this yes is for.
export async function approveTrigger(botId: string, trigger: BotTriggerView) {
  const { id, fingerprint } = trigger
  const name = withHiddenNamed(trigger.name)
  const title = i18n._(msg`Approve “${name}”?`)
  const message = howItRuns(trigger)
  const isAllowed =
    trigger.access === 'full'
      ? await confirmFullAccess(title, message, i18n._(msg`Approve with Full access`))
      : await askFirst({ title, message, yes: i18n._(msg`Approve`) })
  if (!isAllowed) return false
  const done = await attempt(i18n._(msg`Not approved`), () =>
    request({ type: 'answerBotTrigger', botId, triggerId: id, approve: true, ...(fingerprint && { fingerprint }) })
  )
  if (done) void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success)
  await loadBotHome(botId)
  return done
}

export async function declineTrigger(botId: string, trigger: BotTriggerView) {
  const name = withHiddenNamed(trigger.name)
  const isSure = await askFirst({
    title: i18n._(msg`Turn down “${name}”?`),
    message: i18n._(msg`The trigger is removed. It never runs.`),
    yes: i18n._(msg`Turn down`)
  })
  if (!isSure) return false
  const done = await attempt(i18n._(msg`Could not turn it down`), () =>
    request({ type: 'answerBotTrigger', botId, triggerId: trigger.id, approve: false })
  )
  if (done) withoutTrigger(botId, trigger.id)
  else await loadBotHome(botId)
  return done
}

export async function setItemDone(botId: string, itemId: string, done: boolean) {
  const changed = await attempt(i18n._(msg`Could not change the item`), () =>
    request({ type: 'setBotItemDone', botId, itemId, done })
  )
  if (changed) void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success)
  await loadBotHome(botId)
  return changed
}

export async function handOverItem(botId: string, itemId: string) {
  const done = await attempt(i18n._(msg`Could not hand it over`), async () => {
    const { threadId } = await request({ type: 'handOverBotItem', botId, itemId })
    await openChat(threadId)
  })
  if (!done) await loadBotHome(botId)
}
