import { type ReactNode, useEffect, useState } from 'react'

import { Pressable, View } from 'react-native'

import { useLingui } from '@lingui/react/macro'

import { Icon } from '@/components/icon'
import { StatusRing } from '@/components/status-ring'
import { Txt } from '@/components/text'
import type { SentInput } from '@/features/simulators/inputs'
import { inputLabel } from '@/features/simulators/labels'
import type { InputProblem } from '@/features/simulators/use-inputs'
import { silentSeconds } from '@/features/simulators/watch'
import { useTheme } from '@/theme/use-theme'

const SLOW_AFTER_S = 6

function useSeconds(isOn: boolean) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!isOn) return
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [isOn])
  return now
}

type LineProps = { leading: ReactNode; text: string; hint?: string; color?: string; trailing?: ReactNode }

function Line({ leading, text, hint, color, trailing }: LineProps) {
  return (
    <View style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: 10 }}>
      {leading}
      <View style={{ flex: 1 }} accessibilityLiveRegion='polite'>
        <Txt variant='meta' numberOfLines={4} maxFontSizeMultiplier={1.4} color={color}>
          {text}
        </Txt>
        {hint ? (
          <Txt variant='caption' tone='secondary' numberOfLines={2} maxFontSizeMultiplier={1.4}>
            {hint}
          </Txt>
        ) : null}
      </View>
      {trailing}
    </View>
  )
}

function SmallButton({ label, onPress }: { label: string; onPress: () => void }) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole='button'
      style={({ pressed }) => ({
        minHeight: 44,
        paddingHorizontal: 8,
        justifyContent: 'center',
        opacity: pressed ? 0.5 : 1
      })}
    >
      <Txt variant='meta' weight='medium' tone='tint' maxFontSizeMultiplier={1.4}>
        {label}
      </Txt>
    </Pressable>
  )
}

type Props = {
  queue: readonly SentInput[]
  problem: InputProblem | null
  heardAt: number | null
  isLive: boolean
  // What shows while nothing else has to be said.
  quiet: string | null
  users: string | null
  onDropRest: () => void
  onClearProblem: () => void
}

export function StatusStrip(props: Props) {
  const { queue, problem, heardAt, isLive, quiet, users, onDropRest, onClearProblem } = props
  const theme = useTheme()
  const { t } = useLingui()
  const now = useSeconds(isLive)
  const [first] = queue
  const waiting = queue.length - 1
  const silent = isLive ? silentSeconds(heardAt, now) : null
  const runs = first?.startedAt == null ? 0 : Math.max(0, Math.floor((now - first.startedAt) / 1000))

  const line = () => {
    if (problem)
      return (
        <Line
          leading={<Icon name='warning' size={17} color={theme.danger} />}
          text={problem.kind === 'full' ? t`Wait until the last ones are done.` : problem.message}
          trailing={<SmallButton label={t`OK`} onPress={onClearProblem} />}
        />
      )
    if (first)
      return (
        <Line
          leading={<StatusRing state='working' decorative />}
          text={runs < 2 ? t(inputLabel(first.input)) : `${t(inputLabel(first.input))} · ${t`${runs}s`}`}
          hint={
            runs >= SLOW_AFTER_S
              ? t`The first one can take a minute, while the computer gets ready.`
              : waiting > 0
                ? t`${waiting} more waiting`
                : undefined
          }
          trailing={waiting > 0 ? <SmallButton label={t`Drop the rest`} onPress={onDropRest} /> : undefined}
        />
      )
    if (silent !== null)
      return (
        <Line
          leading={<Icon name='clock' size={16} color={theme.warning} />}
          text={t`This picture is old. The last one came ${silent}s ago.`}
          color={theme.warning}
        />
      )
    if (users !== null)
      return (
        <Line
          leading={<StatusRing state='working' size={12} decorative />}
          text={t`Used by ${users}`}
          color={theme.signal}
        />
      )
    return quiet === null ? null : (
      <Txt
        variant='caption'
        tone='secondary'
        numberOfLines={2}
        maxFontSizeMultiplier={1.4}
        style={{ flex: 1, textAlign: 'center' }}
      >
        {quiet}
      </Txt>
    )
  }

  return (
    <View style={{ minHeight: 48, paddingHorizontal: 18, flexDirection: 'row', alignItems: 'center' }}>{line()}</View>
  )
}
