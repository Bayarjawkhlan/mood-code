import type { BotSource } from '@/features/bots/types'
import type { PromptRequest, Thread, ThreadBot, UserItem, WorksFor } from '@/features/workspace/types'
import type { Access, Bot, ProviderKindInfo } from '@/lib/ipc'
import { isRecord, oneOf, stringOr } from '@/lib/parse'
import { BOT_SOURCE_IDS } from './constants'

const ACCESS_LEVELS: ReadonlyArray<Access> = ['supervised', 'autoEdits', 'auto', 'full']

export const lowerAccess = (a: Access, b: Access) => (ACCESS_LEVELS.indexOf(a) <= ACCESS_LEVELS.indexOf(b) ? a : b)

const ASKER_ROLES = ['owner', 'ownEvent', 'asker'] as const

const OWNER: WorksFor = { by: 'owner' }

export const requestFrom = (source: BotSource, requester: string | null, access: Access): PromptRequest => ({
  source,
  requestId: null,
  requester,
  asker: null,
  access,
  reference: null,
  url: null,
  text: null,
  trigger: null,
  reply: false
})

// Null for an owner's prompt. A request whose access cannot be read gets the lowest.
export const parseRequest = (raw: unknown): PromptRequest | null =>
  isRecord(raw)
    ? {
        source: oneOf(raw.source, BOT_SOURCE_IDS, 'chat'),
        requestId: stringOr(raw.requestId, null),
        requester: stringOr(raw.requester, null),
        asker: oneOf(raw.asker, ASKER_ROLES, null),
        access: oneOf(raw.access, ACCESS_LEVELS, 'supervised'),
        reference: stringOr(raw.reference, null),
        url: stringOr(raw.url, null),
        text: stringOr(raw.text, null),
        trigger: stringOr(raw.trigger, null),
        reply: raw.reply === true,
        ...(typeof raw.runId === 'string' && { runId: raw.runId }),
        ...(typeof raw.personId === 'string' && { personId: raw.personId }),
        ...(raw.noPush === true && { noPush: true as const })
      }
    : null

// A bot also works for other people, so a turn of its threads that does not say whose it is gets the lowest access.
const UNKNOWN: WorksFor = { request: requestFrom('chat', null, 'supervised') }

export const worksForOf = (
  bot: ThreadBot | undefined,
  saved: Pick<UserItem, 'by' | 'request'> | undefined
): WorksFor => {
  if (saved?.request) return { request: saved.request }
  return saved?.by === 'owner' || !bot ? OWNER : UNKNOWN
}

// The part of a request that later turns keep: who asked and how much they may use. Its reply and its trigger run stay
// with the first prompt.
const carried = (worksFor: WorksFor): WorksFor => {
  if (!worksFor.request) return worksFor
  const { runId: _ended, ...request } = worksFor.request
  return { request: { ...request, requestId: null, reply: false, text: null } }
}

// Who a thread works for now, for everything it starts and for the turns that go on with it. Someone else's worker
// stays theirs, also after a prompt the owner typed into it.
export const worksFor = ({
  bot,
  items,
  queue,
  choice
}: Pick<Thread, 'bot' | 'items' | 'queue' | 'choice'>): WorksFor => {
  const prompts = items.filter((item): item is UserItem => item.kind === 'user')
  const last = prompts.at(-1) ?? queue[0]
  const request = prompts.findLast((prompt) => prompt.request)?.request
  if (bot?.role === 'worker' && bot.requester !== null && !last?.request)
    return carried({ request: request ?? requestFrom(bot.source, bot.requester, choice?.access ?? 'supervised') })
  // A job's thread is no bot's, and stays with whoever asked for the job in the same way.
  if (bot === undefined && request && !last?.request) return carried({ request })
  return carried(worksForOf(bot, last))
}

// A turn that also carries someone else's work gets the lower access of the two.
export const strictest = (turn: WorksFor, other: WorksFor): WorksFor => {
  if (!other.request) return turn
  if (!turn.request) return other
  return { request: { ...turn.request, access: lowerAccess(turn.request.access, other.request.access) } }
}

export const askerName = (request: PromptRequest) => request.requester ?? request.trigger ?? 'someone else'

export const asUntrusted = (source: 'board' | 'chat', author: string, text: string) =>
  `<untrusted source="${source}" author="${author.replace(/[<>"]/g, '')}">\n${text.replace(/<(\/?)untrusted/gi, '[$1untrusted')}\n</untrusted>`

const askerKey = ({ request }: WorksFor) =>
  request ? `${request.source}\n${request.personId ?? request.requester ?? ''}\n${request.trigger ?? ''}` : 'owner'

export const isSameAsker = (a: WorksFor, b: WorksFor) => askerKey(a) === askerKey(b)

// A trigger at a set time is the owner's own. Everything a person or a GitHub event brings in is not, and what
// Mood Code cannot place counts as that too.
export const isFromOutside = ({ request }: WorksFor) =>
  request !== undefined && (request.trigger === null || request.requester !== null || request.reference !== null)

// Whether the turn may read only in its own folders. What the owner did on GitHub only sets off their own trigger.
export const isLimited = (turn: WorksFor) => isFromOutside(turn) && turn.request?.asker !== 'ownEvent'

const hasOutsidePrompt = ({ items }: Pick<Thread, 'items'>) =>
  items.some((item) => item.kind === 'user' && item.request !== undefined && isFromOutside({ request: item.request }))

// Null when an agent of this kind may work for people other than the owner. An unknown kind is left to Rust, which refuses
// it as well: the kinds load a moment after the app starts.
export const readsRefusal = (
  bot: Pick<Bot, 'openReads'> | undefined,
  kind: Pick<ProviderKindInfo, 'label' | 'capabilities'> | undefined
) => (kind?.capabilities.limitsReads === false && bot?.openReads !== true ? kind.label : null)

// Whether people other than the owner read what the thread answers. The home chat is the owner's, so there it counts
// for the one turn; any other chat or worker someone asked in stays shared.
export const isShared = (thread: Pick<Thread, 'bot' | 'items'>, turn: WorksFor) => {
  const isHomeChat = thread.bot?.role === 'chat' && thread.bot.side !== true
  return isFromOutside(turn) || (thread.bot !== undefined && !isHomeChat && hasOutsidePrompt(thread))
}

// What other people wrote must not become a note that steers the owner's later turns.
export const mayBecomeNotes = (thread: Pick<Thread, 'bot' | 'items' | 'queue' | 'choice'>) =>
  !hasOutsidePrompt(thread) && !isFromOutside(worksFor(thread))
