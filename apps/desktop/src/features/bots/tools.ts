import { t } from '@lingui/core/macro'
import { requesterOf } from '@/features/orchestration/delivery'
import { onBotTool } from '@/features/orchestration/utils'
import { notifyNeedsInput } from '@/features/threads/utils'
import { newId, useWorkspace } from '@/features/workspace/store'
import type { Thread } from '@/features/workspace/types'
import { ipc } from '@/lib/ipc'
import type { Bot, BotToolName, ThreadToolReply, Trigger, TriggerDraft, TriggerFields, WorkIn } from '@/lib/ipc'
import type { Json } from '@/lib/parse'
import { boardText, itemPatchOf, mayUseItem, requestAfter } from './board'
import { isFromOutside, lowerAccess, worksFor } from './caps'
import { COMMENT_MAX_CHARS, DONE_ITEMS_SHOWN, ITEMS_OPEN_MAX } from './constants'
import { addItem, commentOn, findItem, itemsOf, patchItem, workerOf } from './items'
import { dropTriggerRuns } from './requests'
import { useBots } from './store'
import { refusalOf, suggestionDraftOf } from './suggestions'
import { isTriggerLive, pickBotProject, repeatText } from './views'

// The agent reads these replies, so they stay English whatever language the app shows.

const ok = (text: string): ThreadToolReply => ({ text, isError: false })

const refuse = (text: string): never => {
  throw new Error(text)
}

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error))

const timeText = (time: number) => new Date(time).toLocaleString('en', { dateStyle: 'medium', timeStyle: 'short' })

const botOf = (caller: Thread): Bot => {
  const botId = caller.bot?.botId
  return useBots.getState().bots.find((bot) => bot.id === botId) ?? refuse('This bot was deleted.')
}

const botOfChat = (caller: Thread) =>
  caller.bot?.role === 'chat' ? botOf(caller) : refuse('Only a bot’s own chat can use the bot tools.')

const nextRunText = async (trigger: Trigger) => {
  if (trigger.when.type !== 'schedule') return 'when its event happens'
  const [next] = await ipc.schedulePreview(trigger.when.repeat, 1).catch(() => [])
  return next === undefined ? 'not scheduled' : timeText(next)
}

const workInText = (bot: Bot, trigger: Trigger) => {
  if (trigger.workIn.type === 'chat') return 'arrives in a chat of yours'
  const { projectId } = trigger.workIn
  const project = bot.projects.find((candidate) => candidate.id === projectId)?.name ?? 'a removed project'
  return trigger.workIn.type === 'worktree'
    ? `starts a worker in a new worktree of ${project}`
    : `starts a worker in ${project}'s checkout`
}

const whenText = ({ when }: Trigger) => {
  if (when.type === 'schedule') return repeatText(when.repeat)
  if (when.type === 'slack')
    return `when somebody mentions Mood Code in Slack in ${when.channels.map(({ name }) => `#${name}`).join(', ')}`
  if (when.type === 'linear') {
    const teams = when.teams.map(({ name }) => name).join(', ')
    const event = when.event === 'mentioned' ? 'a comment mentions you' : `somebody adds the label ${when.label}`
    return `when in Linear ${event} in ${teams}`
  }
  const filters = when.filters.map(({ field, op, value }) => `${field} ${op} ${value}`).join(' and ')
  return `on GitHub ${when.event} in ${when.repos.join(', ')}${filters === '' ? '' : ` when ${filters}`}`
}

const workInOf = (bot: Bot, fields: TriggerFields): WorkIn => {
  if (fields.workIn === null || fields.workIn === 'chat') return { type: 'chat' }
  const picked = pickBotProject(bot, useWorkspace.getState().projects, fields.project)
  return 'refusal' in picked ? refuse(picked.refusal) : { type: fields.workIn, projectId: picked.project.id }
}

// `parallel` needs a worktree for each run, so the draft without one waits; Rust applies the same rule.
const draftOf = (bot: Bot, fields: TriggerFields, before: Trigger | null): TriggerDraft => {
  const when = fields.when ?? before?.when ?? refuse('Pass "every" for a schedule or "event" for GitHub.')
  const hasNewPlace = fields.workIn !== null || fields.project !== null
  const place = fields.workIn ?? before?.workIn.type ?? 'chat'
  // The owner turned it on for this event and this project. No tool can turn it on.
  const opensPullRequests = before != null && before.pullRequestsIn !== null && fields.when === null && !hasNewPlace
  return {
    name: fields.name ?? before?.name ?? refuse('The trigger needs a name.'),
    prompt: fields.prompt ?? before?.prompt ?? refuse('The trigger needs a prompt.'),
    when,
    workIn: before && !hasNewPlace ? before.workIn : workInOf(bot, { ...fields, workIn: place }),
    access: before?.access ?? bot.accessOwner,
    enabled: fields.enabled ?? before?.enabled ?? true,
    overlap: fields.overlap ?? before?.overlap ?? (when.type === 'schedule' ? 'skip' : 'wait'),
    retries: fields.retries ?? before?.retries ?? 0,
    opensPullRequests,
    pullRequestsIn: opensPullRequests ? before.pullRequestsIn : null
  }
}

const readFields = (args: Json) => ipc.botsTriggerArgs(args).catch((error: unknown) => refuse(errorText(error)))

const setTriggers = (botId: string, update: (triggers: Array<Trigger>) => Array<Trigger>) =>
  useBots
    .getState()
    .setBots(
      useBots.getState().bots.map((bot) => (bot.id === botId ? { ...bot, triggers: update(bot.triggers) } : bot))
    )

const createTrigger = async (caller: Thread, args: Json) => {
  const bot = botOfChat(caller)
  const fields = await readFields(args)
  const draft = draftOf(bot, fields, null)
  const by = requesterOf(caller)
  const cap = by === null ? null : lowerAccess(bot.accessOthersMax, worksFor(caller).request?.access ?? 'supervised')
  const starter = bot.starterTriggers.find((item) => item.name === fields.starter) ?? null
  const trigger = await ipc
    .botsTriggerCreate(
      bot.id,
      { ...draft, access: cap === null ? draft.access : lowerAccess(draft.access, cap) },
      by === null ? starter : null,
      by === null || cap === null ? null : { by, cap }
    )
    .catch((error: unknown) => refuse(errorText(error)))
  setTriggers(bot.id, (triggers) => [...triggers.filter((item) => item.id !== trigger.id), trigger])
  const what = `Created trigger "${trigger.name}" (${trigger.id}): runs ${whenText(trigger)} and ${workInText(bot, trigger)}.`
  if (trigger.proposal) {
    const { name } = trigger
    void notifyNeedsInput(caller.id, t`Wants a trigger: ${name}`)
    return ok(
      `${what} ${trigger.proposal.by} asked for it, not the owner, so it stays off until the owner approves it in your Triggers section. Say so in your answer.`
    )
  }
  const paused = bot.paused ? ' The bot is paused, so it fires only once the owner resumes it.' : ''
  return ok(
    `${what} Next run: ${await nextRunText(trigger)}.${paused} The owner can edit, pause or delete it in your Triggers section.`
  )
}

const ownTrigger = (caller: Thread, triggerId: string | null, tool: string) => {
  const bot = botOfChat(caller)
  const by = requesterOf(caller)
  if (by !== null) return refuse(`${by} asked for this work, not the owner, so ${tool} is not available.`)
  const trigger = bot.triggers.find((item) => item.id === triggerId)
  return trigger ? { bot, trigger } : refuse(`You have no trigger ${triggerId}. bot_trigger_list shows them.`)
}

const updateTrigger = async (caller: Thread, args: Json) => {
  const fields = await readFields(args)
  const { bot, trigger } = ownTrigger(caller, fields.triggerId, 'bot_trigger_update')
  const saved = await ipc
    .botsTriggerUpdate(bot.id, trigger.id, draftOf(bot, fields, trigger))
    .catch((error: unknown) => refuse(errorText(error)))
  setTriggers(bot.id, (triggers) => triggers.map((item) => (item.id === saved.id ? saved : item)))
  const state = saved.enabled ? `Next run: ${await nextRunText(saved)}.` : 'It is off.'
  return ok(
    `Changed trigger "${saved.name}": runs ${whenText(saved)} and ${workInText(bot, saved)}, access ${saved.access}. ${state}`
  )
}

const deleteTrigger = async (caller: Thread, args: Json) => {
  const triggerId = typeof args.triggerId === 'string' ? args.triggerId : null
  const { bot, trigger } = ownTrigger(caller, triggerId, 'bot_trigger_delete')
  await ipc.botsTriggerDelete(bot.id, trigger.id).catch((error: unknown) => refuse(errorText(error)))
  setTriggers(bot.id, (triggers) => triggers.filter((item) => item.id !== trigger.id))
  dropTriggerRuns(trigger.id)
  return ok(`Deleted trigger "${trigger.name}".`)
}

const triggerState = async (bot: Bot, trigger: Trigger) => {
  if (trigger.proposal) return `waits for the owner's approval, ${trigger.proposal.by} asked for it`
  if (isTriggerLive(bot, trigger)) return `on, next ${await nextRunText(trigger)}`
  return bot.paused ? 'paused with the bot' : 'off'
}

const listTriggers = async (caller: Thread) => {
  const bot = botOfChat(caller)
  if (isFromOutside(worksFor(caller)))
    return refuse(`${requesterOf(caller)} asked for this, not the owner, so your triggers stay private.`)
  if (bot.triggers.length === 0) return ok('You have no triggers yet.')
  const { runs } = useBots.getState()
  const lines = await Promise.all(
    bot.triggers.map(async (trigger) => {
      const last = runs[trigger.id]?.[0]
      const lastText = last ? `last ran ${timeText(last.startedAt)} (${last.status})` : 'never ran'
      return `- ${trigger.name} (${trigger.id}): ${whenText(trigger)}, ${workInText(bot, trigger)}; ${await triggerState(bot, trigger)}; ${lastText}`
    })
  )
  return ok(lines.join('\n'))
}

const boardOf = (caller: Thread, botId: string) => {
  const turn = worksFor(caller)
  const items = itemsOf(botId).filter((item) => mayUseItem(turn, item))
  const done = items.filter((item) => item.state === 'done').sort((a, b) => b.updatedAt - a.updatedAt)
  const shown = [...items.filter((item) => item.state !== 'done'), ...done.slice(0, DONE_ITEMS_SHOWN)]
  const { threads } = useWorkspace.getState()
  return boardText(shown, (threadId) => workerOf(threads, threadId), Date.now())
}

const addToBoard = (caller: Thread, args: Json) => {
  const bot = botOfChat(caller)
  const patch = itemPatchOf(args)
  if ('refusal' in patch) return refuse(patch.refusal)
  const title = patch.title ?? refuse('bot_item_add needs a title.')
  const item = addItem({ ...patch, title, botId: bot.id, by: 'bot', request: worksFor(caller).request ?? null })
  if (!item) return refuse(`Your board has ${ITEMS_OPEN_MAX} open items, which is the most. Close some first.`)
  return ok(`Added ${item.id} "${item.title}" as ${item.state}.`)
}

const updateOnBoard = (caller: Thread, args: Json) => {
  const bot = botOfChat(caller)
  const itemId = typeof args.itemId === 'string' ? args.itemId : ''
  const turn = worksFor(caller)
  const item = findItem(bot.id, itemId)
  if (!item || !mayUseItem(turn, item)) return refuse(`Your board has no item ${itemId}. bot_item_list shows them.`)
  const patch = itemPatchOf(args)
  if ('refusal' in patch) return refuse(patch.refusal)
  const comment = typeof args.comment === 'string' ? args.comment.trim() : ''
  if (comment.length > COMMENT_MAX_CHARS) return refuse(`comment can have at most ${COMMENT_MAX_CHARS} characters.`)
  const { state: _state, ...words } = patch
  const isReworded = comment !== '' || Object.keys(words).length > 0
  patchItem(bot.id, item.id, { ...patch, ...(isReworded && { request: requestAfter(item, turn) }) })
  if (comment !== '') commentOn(bot.id, item.id, 'bot', comment)
  return ok(`Changed ${item.id} "${patch.title ?? item.title}", now ${patch.state ?? item.state}.`)
}

const suggest = (caller: Thread, args: Json) => {
  if (caller.bot?.role !== 'look') return refuse('bot_suggest is only for looking around.')
  const { botId } = caller.bot
  const { looks, suggestions, setSuggestions } = useBots.getState()
  const look = (looks[botId] ?? []).find((item) => item.threadId === caller.id && item.status === 'running')
  if (!look) return refuse('This look has ended.')
  const draft = suggestionDraftOf(args)
  if ('refusal' in draft) return refuse(draft.refusal)
  const refusal = refusalOf(suggestions[botId] ?? [], draft, look.id)
  if (refusal !== null) return refuse(refusal)
  setSuggestions(botId, (known) => [
    { ...draft, id: newId(), at: Date.now(), lookId: look.id, state: 'open' },
    ...known
  ])
  return ok(`Suggested "${draft.title}". The owner sees it on your Home.`)
}

const handleBotTool = async (caller: Thread, tool: BotToolName, args: Json): Promise<ThreadToolReply> => {
  try {
    switch (tool) {
      case 'bot_trigger_create':
        return await createTrigger(caller, args)
      case 'bot_trigger_update':
        return await updateTrigger(caller, args)
      case 'bot_trigger_delete':
        return await deleteTrigger(caller, args)
      case 'bot_trigger_list':
        return await listTriggers(caller)
      case 'bot_item_add':
        return addToBoard(caller, args)
      case 'bot_item_update':
        return updateOnBoard(caller, args)
      case 'bot_item_list':
        return ok(boardOf(caller, caller.bot?.role === 'look' ? botOf(caller).id : botOfChat(caller).id))
      case 'bot_suggest':
        return suggest(caller, args)
    }
  } catch (error) {
    return { text: errorText(error), isError: true }
  }
}

export const startBotTools = () => onBotTool(handleBotTool)
