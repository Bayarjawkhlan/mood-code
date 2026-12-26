import { useState } from 'react'

import { Pressable, ScrollView, View } from 'react-native'

import { useLingui } from '@lingui/react/macro'
import * as Haptics from 'expo-haptics'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { GroupCard } from '@/components/grouped'
import { Icon } from '@/components/icon'
import { StateView } from '@/components/state-view'
import { Txt } from '@/components/text'
import { setFactory } from '@/features/jobs/actions'
import { Setting, SwitchValue } from '@/features/jobs/form-parts'
import { CancelHeader, Label } from '@/features/jobs/sheet'
import { useConnection } from '@/stores/connection'
import { useJobs } from '@/stores/jobs'
import { useTheme } from '@/theme/use-theme'

type StepperProps = { label: string; value: number; max: number; disabled: boolean; onChange: (value: number) => void }

function Stepper({ label, value, max, disabled, onChange }: StepperProps) {
  const theme = useTheme()
  const { t } = useLingui()
  const step = (next: number) => {
    void Haptics.selectionAsync()
    onChange(next)
  }
  const button = (icon: 'minus' | 'plus', name: string, next: number) => {
    const isOff = disabled || next < 1 || next > max
    return (
      <Pressable
        onPress={() => step(next)}
        disabled={isOff}
        accessibilityRole='button'
        accessibilityLabel={name}
        accessibilityState={{ disabled: isOff }}
        style={({ pressed }) => ({
          width: 44,
          height: 44,
          alignItems: 'center',
          justifyContent: 'center',
          opacity: isOff ? 0.3 : pressed ? 0.5 : 1
        })}
      >
        <Icon name={icon} size={16} color={theme.text} weight='semibold' />
      </Pressable>
    )
  }
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center' }}>
      {button('minus', t`${label}: one less`, value - 1)}
      <Txt
        weight='medium'
        accessibilityLabel={`${label}: ${value}`}
        style={{ minWidth: 26, textAlign: 'center', fontVariant: ['tabular-nums'] }}
      >
        {value}
      </Txt>
      {button('plus', t`${label}: one more`, value + 1)}
    </View>
  )
}

export default function JobFactorySheet() {
  const theme = useTheme()
  const { t } = useLingui()
  const insets = useSafeAreaInsets()
  const factory = useJobs((state) => state.board?.factory)
  const connected = useConnection((state) => state.status.kind === 'connected')
  // What was asked for, until the board says so itself.
  const [wanted, setWanted] = useState<{ paused?: boolean; total?: number; perProject?: number }>({})
  if (!factory) return <StateView loading message={t`Loading the jobs…`} />

  const change = async (patch: typeof wanted) => {
    setWanted((current) => ({ ...current, ...patch }))
    await setFactory(patch)
    setWanted({})
  }
  const { text, running, limitMax } = factory
  const paused = wanted.paused ?? factory.paused
  const total = wanted.total ?? factory.total
  const perProject = wanted.perProject ?? factory.perProject

  return (
    <ScrollView contentContainerStyle={{ paddingBottom: insets.bottom + 24 }}>
      <CancelHeader title={t`Factory`} />
      <View style={{ paddingHorizontal: 23, paddingBottom: 18, gap: 4 }}>
        <Txt weight='medium'>{text}</Txt>
        <Txt variant='meta' tone='secondary'>
          {t`${running} of ${factory.total} at once`}
        </Txt>
      </View>
      <GroupCard>
        <Setting
          label={t`Start queued jobs`}
          hint={t`Turned off, what runs goes on and nothing new starts.`}
          wrap={false}
          trailing={
            <SwitchValue
              label={t`Start queued jobs`}
              value={!paused}
              disabled={!connected}
              onValueChange={(on) => void change({ paused: !on })}
            />
          }
        />
      </GroupCard>
      <Label hint={t`More at once uses up the limits of your accounts sooner.`}>{t`At once`}</Label>
      <GroupCard>
        <Setting
          label={t`All together`}
          wrap={false}
          separator
          trailing={
            <Stepper
              label={t`All together`}
              value={total}
              max={limitMax}
              disabled={!connected}
              onChange={(next) => void change({ total: next })}
            />
          }
        />
        <Setting
          label={t`In one project`}
          wrap={false}
          trailing={
            <Stepper
              label={t`In one project`}
              value={perProject}
              max={limitMax}
              disabled={!connected}
              onChange={(next) => void change({ perProject: next })}
            />
          }
        />
      </GroupCard>
      <Txt variant='caption' color={theme.textSecondary} style={{ paddingHorizontal: 23, paddingTop: 10 }}>
        {t`These are settings of the computer. They count for every phone and window.`}
      </Txt>
    </ScrollView>
  )
}
