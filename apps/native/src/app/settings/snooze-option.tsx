import { useState } from 'react'

import { TextInput, View } from 'react-native'

import { useLingui } from '@lingui/react/macro'
import type { SnoozeDay, SnoozePresetView } from '@mood-code/protocol'
import { router, useLocalSearchParams } from 'expo-router'

import { Button } from '@/components/button'
import { ClockField } from '@/components/clock-field'
import { GroupCard, SectionHeader } from '@/components/grouped'
import { Txt } from '@/components/text'
import { MenuValue, Setting } from '@/features/jobs/form-parts'
import { SNOOZE_UNITS, type SnoozeUnit, presetProblem, splitMinutes } from '@/features/settings/changes'
import { ChoiceRow } from '@/features/settings/rows'
import { ServerNotice, applyServerSetting, useServerSettingsScreen } from '@/features/settings/server-settings'
import { SettingsPage } from '@/features/settings/settings-page'
import { DAY_LABELS, UNIT_LABELS, presetText, timeOf } from '@/features/settings/snooze-text'
import { useBusy } from '@/lib/use-busy'
import { useServerSettings } from '@/stores/server-settings'
import { FONTS } from '@/theme/fonts'
import { useTheme } from '@/theme/use-theme'

const DAYS = [
  'today',
  'tomorrow',
  'monday',
  'tuesday',
  'wednesday',
  'thursday',
  'friday',
  'saturday',
  'sunday'
] as const satisfies readonly SnoozeDay[]

const UNITS = Object.keys(SNOOZE_UNITS) as SnoozeUnit[]

const twoDigits = (value: number) => String(value).padStart(2, '0')

export default function SnoozeOptionScreen() {
  const theme = useTheme()
  const { t } = useLingui()
  const { index } = useLocalSearchParams<{ index?: string }>()
  const { connected, supported, settings } = useServerSettingsScreen()
  const [busy, run] = useBusy()
  // The list as it was when this page opened: the desktop refuses a change that was made on another one.
  const [seen] = useState(() => useServerSettings.getState().settings?.agents?.snooze.presets ?? [])
  const editing = index === undefined ? undefined : seen[Number(index)]
  const [kind, setKind] = useState<SnoozePresetView['type']>(editing?.type ?? 'after')
  const start = editing?.type === 'after' ? splitMinutes(editing.minutes) : { amount: 2, unit: 'hours' as const }
  const [amount, setAmount] = useState(String(start.amount))
  const [unit, setUnit] = useState<SnoozeUnit>(start.unit)
  const [day, setDay] = useState<SnoozeDay>(editing?.type === 'at' ? editing.day : 'tomorrow')
  const [time, setTime] = useState(editing?.type === 'at' ? editing.time : '09:00')

  const { hour, minute } = timeOf(time)
  const preset: SnoozePresetView =
    kind === 'after'
      ? { type: 'after', minutes: Number.parseInt(amount, 10) * SNOOZE_UNITS[unit] }
      : { type: 'at', day, time }
  const maxMinutes = settings?.agents?.snooze.maxMinutes ?? 0
  const maxDays = Math.floor(maxMinutes / SNOOZE_UNITS.days)
  const others = seen.filter((other) => other !== editing)
  const problem = presetProblem(preset, others, maxMinutes)
  const problems = {
    empty: t`Type a number, 1 or more.`,
    tooLong: t`At most ${maxDays} days.`,
    twice: t`This option is there already.`
  }

  const save = () =>
    run(async () => {
      const presets = editing ? seen.map((other) => (other === editing ? preset : other)) : [...seen, preset]
      // A list that changed meanwhile was loaded again, and it is on the page before this one.
      await applyServerSetting({ setting: 'snoozePresets', presets, seen })
      router.back()
    })

  return (
    <SettingsPage title={editing ? t`Snooze option` : t`New snooze option`}>
      <ServerNotice connected={connected} supported={supported} />
      {settings?.agents ? (
        <>
          <SectionHeader title={t`Wake the thread`} />
          <GroupCard>
            <ChoiceRow
              label={t`After some time`}
              selected={kind === 'after'}
              separator
              onSelect={() => setKind('after')}
            />
            <ChoiceRow label={t`On a day, at a time`} selected={kind === 'at'} onSelect={() => setKind('at')} />
          </GroupCard>
          <GroupCard style={{ marginTop: 14 }}>
            {kind === 'after' ? (
              <>
                <Setting
                  label={t`How long`}
                  separator
                  trailing={
                    <TextInput
                      value={amount}
                      onChangeText={(text) => setAmount(text.replaceAll(/\D/g, '').slice(0, 5))}
                      keyboardType='number-pad'
                      selectTextOnFocus
                      accessibilityLabel={t`How long`}
                      selectionColor={theme.tint}
                      style={{
                        minWidth: 80,
                        height: 44,
                        paddingVertical: 0,
                        paddingHorizontal: 10,
                        textAlign: 'right',
                        color: theme.text,
                        fontFamily: FONTS.monoMedium,
                        fontSize: 17
                      }}
                    />
                  }
                />
                <Setting
                  label={t`Unit`}
                  trailing={
                    <MenuValue
                      label={t`Unit`}
                      value={t(UNIT_LABELS[unit])}
                      options={UNITS.map((id) => ({ id, label: t(UNIT_LABELS[id]) }))}
                      selected={unit}
                      onChoose={(id) => setUnit(UNITS.find((candidate) => candidate === id) ?? unit)}
                    />
                  }
                />
              </>
            ) : (
              <>
                <Setting
                  label={t`Day`}
                  separator
                  trailing={
                    <MenuValue
                      label={t`Day`}
                      value={t(DAY_LABELS[day])}
                      options={DAYS.map((id) => ({ id, label: t(DAY_LABELS[id]) }))}
                      selected={day}
                      onChoose={(id) => setDay(DAYS.find((candidate) => candidate === id) ?? day)}
                    />
                  }
                />
                <Setting
                  label={t`Time`}
                  trailing={
                    <ClockField
                      hour={hour}
                      minute={minute}
                      onChange={(h, m) => setTime(`${twoDigits(h)}:${twoDigits(m)}`)}
                    />
                  }
                />
              </>
            )}
          </GroupCard>
          <View style={{ paddingHorizontal: 17, paddingTop: 16, gap: 8 }}>
            <Txt variant='meta' tone={problem === null ? 'secondary' : 'warning'} style={{ textAlign: 'center' }}>
              {problem === null ? presetText(t, preset) : problems[problem]}
            </Txt>
            <Button
              label={t`Save`}
              kind='primary'
              grow
              disabled={problem !== null || busy || !connected}
              onPress={save}
            />
          </View>
        </>
      ) : null}
    </SettingsPage>
  )
}
