import type { MessageDescriptor } from '@lingui/core'
import { msg } from '@lingui/core/macro'
import type { Command, KeyOverrides } from '@/features/shortcuts/types'
import { keysOf, stepsOf } from '@/features/shortcuts/utils'
import { translate } from '@/lib/i18n'
import type { TriggerKey } from '@/lib/ipc'
import { isMacOS } from '@/lib/utils'

type KeyName = { mac: MessageDescriptor; other: MessageDescriptor; modifier: string }

const TRIGGER_KEYS: Record<TriggerKey, KeyName> = {
  ControlLeft: { mac: msg`Left Control ⌃`, other: msg`Left Ctrl`, modifier: 'Ctrl' },
  ControlRight: { mac: msg`Right Control ⌃`, other: msg`Right Ctrl`, modifier: 'Ctrl' },
  AltLeft: { mac: msg`Left Option ⌥`, other: msg`Left Alt`, modifier: 'Alt' },
  AltRight: { mac: msg`Right Option ⌥`, other: msg`Right Alt`, modifier: 'Alt' },
  MetaLeft: { mac: msg`Left Command ⌘`, other: msg`Left Windows key`, modifier: 'Meta' },
  MetaRight: { mac: msg`Right Command ⌘`, other: msg`Right Windows key`, modifier: 'Meta' }
}

const isTriggerKey = (code: unknown): code is TriggerKey =>
  typeof code === 'string' && Object.hasOwn(TRIGGER_KEYS, code)

export const parseTriggerKey = (value: unknown): TriggerKey | 'default' => (isTriggerKey(value) ? value : 'default')

export const triggerKeyText = (key: TriggerKey | 'default') => {
  if (key === 'default') return translate(msg`Default`)
  return translate(isMacOS() ? TRIGGER_KEYS[key].mac : TRIGGER_KEYS[key].other)
}

// Mood Code's own shortcuts held with this key. They go on working, because their second key cancels the dictation.
export const shortcutsWith = (key: TriggerKey, commands: ReadonlyArray<Command>, overrides: KeyOverrides) =>
  commands.filter((command) => {
    const binding = keysOf(command, overrides)
    return binding !== null && stepsOf(binding).some((step) => step.split('+').includes(TRIGGER_KEYS[key].modifier))
  })

type Recording = { last: TriggerKey | null; hasOtherKey: boolean }

export type RecordedKey =
  | { type: 'waiting'; recording: Recording; hasWrongKey: boolean }
  | { type: 'cancelled' }
  | { type: 'recorded'; key: TriggerKey }

export const NOTHING_RECORDED: Recording = { last: null, hasOtherKey: false }

// A key counts when it was pressed and let go alone. AltGr arrives on Windows as a left Ctrl and then the right Alt, so
// the last one pressed is the one that was meant.
export const recordKey = (recording: Recording, event: { type: string; code: string }): RecordedKey => {
  if (event.type === 'keydown') {
    if (event.code === 'Escape') return { type: 'cancelled' }
    if (isTriggerKey(event.code)) {
      return { type: 'waiting', recording: { ...recording, last: event.code }, hasWrongKey: false }
    }
    return { type: 'waiting', recording: { last: recording.last, hasOtherKey: true }, hasWrongKey: true }
  }
  if (recording.last === null || recording.hasOtherKey) {
    return { type: 'waiting', recording: NOTHING_RECORDED, hasWrongKey: recording.hasOtherKey }
  }
  return { type: 'recorded', key: recording.last }
}
