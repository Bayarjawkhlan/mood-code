import type { MessageDescriptor } from '@lingui/core'
import { msg, plural } from '@lingui/core/macro'
import type { SnoozeDay, SnoozePresetView } from '@mood-code/protocol'

import { clockText } from '@/features/automations/labels'
import { type SnoozeUnit, splitMinutes } from '@/features/settings/changes'
import type { Translate } from '@/locales/i18n'

export const DAY_LABELS: Record<SnoozeDay, MessageDescriptor> = {
  today: msg`Today`,
  tomorrow: msg`Tomorrow`,
  monday: msg`Monday`,
  tuesday: msg`Tuesday`,
  wednesday: msg`Wednesday`,
  thursday: msg`Thursday`,
  friday: msg`Friday`,
  saturday: msg`Saturday`,
  sunday: msg`Sunday`
}

export const UNIT_LABELS: Record<SnoozeUnit, MessageDescriptor> = {
  minutes: msg`Minutes`,
  hours: msg`Hours`,
  days: msg`Days`
}

export function timeOf(time: string): { hour: number; minute: number } {
  const [hour = 9, minute = 0] = time.split(':').map(Number)
  return { hour, minute }
}

export function presetText(t: Translate, preset: SnoozePresetView) {
  if (preset.type === 'at') {
    const day = t(DAY_LABELS[preset.day])
    const { hour, minute } = timeOf(preset.time)
    const time = clockText(hour, minute)
    return t(msg`${day} at ${time}`)
  }
  const { amount, unit } = splitMinutes(preset.minutes)
  switch (unit) {
    case 'minutes':
      return t(msg`${plural(amount, { one: 'In # minute', other: 'In # minutes' })}`)
    case 'hours':
      return t(msg`${plural(amount, { one: 'In # hour', other: 'In # hours' })}`)
    case 'days':
      return t(msg`${plural(amount, { one: 'In # day', other: 'In # days' })}`)
  }
}
