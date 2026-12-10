import { i18n } from '@lingui/core'
import type { MessageDescriptor } from '@lingui/core'
import { toolCallInfo } from '@mood-code/protocol/tools'
import { beforeAll, describe, expect, it } from 'vitest'

import { messages as de } from '@/locales/de/messages.po'
import { messages as en } from '@/locales/en/messages.po'

import { liveText, runSentence } from './tool-runs'

const t = (descriptor: MessageDescriptor) => i18n._(descriptor)

const calls = [
  toolCallInfo('mcp__claude_ai_Sentry__search_issues', '{"query":"x"}'),
  toolCallInfo('Bash', 'ls'),
  toolCallInfo('Bash', 'pnpm test'),
  toolCallInfo('Edit', '/w/a.ts')
]

beforeAll(() => {
  i18n.load({ en, de })
})

describe('runSentence on the phone', () => {
  it('words a run like the desktop in English', () => {
    i18n.activate('en')
    expect(runSentence(t, calls.slice(1, 3))).toBe('Ran 2 commands')
    expect(runSentence(t, calls)).toBe('Used Sentry, ran 2 commands and changed 1 file')
    expect(liveText(t, toolCallInfo('Read', '/w/src/app.ts'))).toBe('Reading app.ts')
  })

  it('words a run in German', () => {
    i18n.activate('de')
    expect(runSentence(t, calls)).toBe('Sentry verwendet, 2 Befehle ausgeführt und 1 Datei geändert')
  })
})
