import { View } from 'react-native'

import { useLingui } from '@lingui/react/macro'
import type { LimitWindowView } from '@mood-code/protocol'

import { Txt } from '@/components/text'
import { RADIUS } from '@/theme/identity'
import { useTheme } from '@/theme/use-theme'

import { countdown, paceOf } from './utils'

export function LimitCard({ window, now }: { window: LimitWindowView; now: number }) {
  const theme = useTheme()
  const { t, i18n } = useLingui()
  const left = 1 - window.usedFraction
  const percent = new Intl.NumberFormat(i18n.locale, { style: 'percent', maximumFractionDigits: 0 }).format(left)
  const label = window.label ?? ''
  const title = (() => {
    switch (window.kind) {
      case 'session':
        return t`Session`
      case 'weekly':
        return t`Weekly`
      case 'weeklyModel':
        return t`Weekly · ${label}`
      case 'other':
        return label
    }
  })()
  const paceKind = paceOf(window, now)
  const pace = (() => {
    switch (paceKind) {
      case 'under':
        return t`Under pace`
      case 'on':
        return t`On pace`
      case 'over':
        return t`Over pace`
      case null:
        return null
    }
  })()
  const resetsAt = window.resetsAt ?? null
  const until = resetsAt === null ? null : countdown(t, resetsAt, now)
  return (
    <View
      style={{
        marginHorizontal: 17,
        marginBottom: 12,
        padding: 16,
        gap: 10,
        borderRadius: RADIUS,
        backgroundColor: theme.surfaceGroup
      }}
    >
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 12 }}>
        <Txt weight='medium' style={{ flex: 1 }}>
          {title}
        </Txt>
        {pace ? (
          <Txt variant='meta' tone={paceKind === 'over' ? 'warning' : 'secondary'}>
            {pace}
          </Txt>
        ) : null}
      </View>
      <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 6 }}>
        <Txt weight='semibold' style={{ fontSize: 40, lineHeight: 46 }}>
          {percent}
        </Txt>
        <Txt variant='meta' tone='secondary'>
          {t`left`}
        </Txt>
      </View>
      {until ? (
        <Txt variant='caption' tone='secondary'>
          {t`Resets in ${until}`}
        </Txt>
      ) : null}
      <View
        accessible
        accessibilityRole='progressbar'
        accessibilityValue={{ min: 0, max: 100, now: Math.round(left * 100) }}
        style={{ height: 8, borderRadius: RADIUS, backgroundColor: theme.rule, overflow: 'hidden' }}
      >
        <View style={{ width: `${left * 100}%`, height: '100%', backgroundColor: theme.tint }} />
      </View>
    </View>
  )
}
