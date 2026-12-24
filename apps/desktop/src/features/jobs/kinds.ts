import type { JobRisk } from '@/lib/ipc'
import { SMALL_CHANGE } from './constants'
import type { Job, JobChange, JobDraft, JobKind } from './types'

const CHANGE_WORDS =
  'add|allow|apply|build|bring|bump|change|clean up|convert|create|cut|delete|disable|drop|enable|extend|fix|hide|implement|improve|install|let|make(?! an? (?:comparison|list|report|table|overview))|merge|migrate|move|open|port|refactor|remember|remove|rename|replace|restore|rewrite|save|set up|ship|show|simplify|speed up|split|stop|store|support|switch|turn|update|upgrade|use|wire'

const ASK_WORDS =
  'research|investigate|find out|figure out|look into|look up|compare|comparison|explain|evaluate|analy[sz]e|explore|why|is it possible|would it be possible|is there|are there|pros and cons|what (?:is|are|does|do|would|happens|it takes)|which \\w+ (?:is|are|should|would|fits|does)|how (?:does|do|is|are|much|many|long|hard|could|would|can|should)|should (?:we|i)'

const CHANGES_FIRST = new RegExp(
  `^\\W*(?:(?:please|let'?s|(?:can|could|would) you(?: please)?|(?:we|i) (?:need|want)(?: you)? to)\\s+)?(?:${CHANGE_WORDS})\\b`,
  'i'
)

const ASKS = new RegExp(`\\b(?:${ASK_WORDS})\\b|\\?\\s*$`, 'i')

// Deep in a description these words say little ("this is why users leave"), so only the start of a sentence counts there.
const ASKS_IN_TEXT = new RegExp(
  `(?:^|[.!?:\\n]\\s*(?:[-*]\\s*)?|\\bplease\\s+|\\bwant (?:you )?to\\s+)(?:${ASK_WORDS})\\b`,
  'i'
)

const CHANGES_TOO = new RegExp(
  `(?:\\b(?:and|then)\\s+(?:then\\s+|also\\s+)?|[.!?:\\n]\\s*(?:[-*]\\s*)?)(?:${CHANGE_WORDS})\\b`,
  'i'
)

// "Do a deep research using a skill, then get a task and add a job" asks for research, whatever verbs come later in it.
const ORDERS_RESEARCH =
  /^\W*(?:please\s+)?(?:(?:do|make|run|start|use)\s+)?(?:(?:an?|some|the|bit of|deep|quick|short|small|little|thorough|web|online)\s+)*\/?(?:deep-)?(?:research|investigation)\b(?!\s+(?:page|view|tab|screen|section|feature|button|jobs?|agents?|mode|kind|tool)\b)/i

const ORDERS_CODE = /\b(?:and|then)\s+(?:then\s+|also\s+)?(?:fix|implement|build|refactor|migrate|rewrite|commit)\b/i

type Told = Pick<JobDraft, 'title' | 'description' | 'quote'>

export const guessKind = ({ title, description, quote }: Told): JobKind => {
  if (CHANGES_FIRST.test(title)) return 'code'
  const text = description.trim() || (quote?.text.trim() ?? '')
  if ((ORDERS_RESEARCH.test(title) || ORDERS_RESEARCH.test(text)) && !ORDERS_CODE.test(`${title}\n${text}`)) {
    return 'research'
  }
  if (!ASKS.test(title.trim()) && !ASKS_IN_TEXT.test(text)) return 'code'
  return CHANGES_TOO.test(`${title.trim()}\n${text}`) ? 'code' : 'research'
}

export const withKind = (draft: JobDraft): JobDraft =>
  draft.kindBy === 'user' ? draft : { ...draft, kind: guessKind(draft), kindBy: 'guess' }

type Change = Pick<JobChange, 'fileCount' | 'added' | 'removed' | 'inputs'>

export const isShort = ({ fileCount, added, removed, inputs }: Change) =>
  fileCount <= SMALL_CHANGE.files && added + removed <= SMALL_CHANGE.lines && inputs.length === 0

// `found` is what the risk rules say, or null when nobody could ask them.
export const kindOfFiles = (
  change: Change,
  { found, hadObjection }: { found: ReadonlyArray<JobRisk> | null } & Pick<Job, 'hadObjection'>
): JobKind => {
  // A reviewer objected, so cutting the change down does not get it past the next one.
  if (hadObjection) return 'code'
  if (change.fileCount === 0) return 'research'
  return isShort(change) && found?.length === 0 ? 'small' : 'code'
}

export const canFlipKind = ({ recipe, startedAt, threadId }: Pick<Job, 'recipe' | 'startedAt' | 'threadId'>) =>
  recipe === 'auto' && startedAt === null && threadId === null

export const flippedKind = (kind: JobKind): JobKind => (kind === 'research' ? 'code' : 'research')
