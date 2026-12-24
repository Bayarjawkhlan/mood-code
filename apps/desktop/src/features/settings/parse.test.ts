import { expect, it, vi } from 'vitest'
import { parseSettings } from './parse'
import { DEFAULT_SETTINGS } from './store'

vi.hoisted(() => vi.stubGlobal('document', { documentElement: {} }))
vi.mock('sonner', () => ({ toast: () => undefined }))

const ADDED = [
  'rowLayout',
  'rowSpacing',
  'hoverCard',
  'hoverCardLines',
  'projectOrder',
  'threadOrder',
  'enterWhileWorking',
  'openThreadAt',
  'terminalFontFamily',
  'contrast',
  'motion',
  'chatCodeWrap',
  'diffFilesStart',
  'autoSettleKeepOpenPr',
  'settleMerged',
  'mergeWith',
  'lastMergeMethod',
  'agentCredits',
  'terminalCursor',
  'terminalCursorBlink',
  'terminalLineHeight',
  'threadTitles',
  'titleAgent',
  'titleInstance',
  'titleModel',
  'jobReviewer',
  'jobReviewerModel',
  'suggestPrompts'
]

it('loads settings saved before the newest ones existed and leaves the old values alone', () => {
  const chosen = { chatWidth: 'wide', threadTimes: 'clock', autoSettle: true, autoSettleDays: 9, terminalFontSize: 15 }
  const saved = Object.fromEntries(
    Object.entries({ ...DEFAULT_SETTINGS, ...chosen }).filter(([field]) => !ADDED.includes(field))
  )
  expect(parseSettings(JSON.parse(JSON.stringify(saved)))).toEqual({ ...DEFAULT_SETTINGS, ...chosen })
})

it('takes only a title agent that can write titles', () => {
  expect(parseSettings({ titleAgent: 'codex' }).titleAgent).toBe('codex')
  expect(parseSettings({ titleAgent: 'gemini' }).titleAgent).toBe('default')
})

it('dictates in English unless a language was chosen', () => {
  expect(parseSettings({ voiceLanguage: 'system' }).voiceLanguage).toBe('en')
  expect(parseSettings({ voiceLanguage: 'de' }).voiceLanguage).toBe('de')
})

it('keeps dictate anywhere off for a state from before it, and drops a key it does not know', () => {
  expect(parseSettings({ voiceModel: 'whisper-base' })).toMatchObject({
    voiceAnywhere: false,
    voiceAnywhereKey: 'default'
  })
  expect(parseSettings({ voiceAnywhere: 'yes', voiceAnywhereKey: 'KeyA' })).toMatchObject({
    voiceAnywhere: false,
    voiceAnywhereKey: 'default'
  })
  expect(parseSettings({ voiceAnywhere: true, voiceAnywhereKey: 'MetaRight' })).toMatchObject({
    voiceAnywhere: true,
    voiceAnywhereKey: 'MetaRight'
  })
})
