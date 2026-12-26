import type { ReactNode } from 'react'

import { ActivityIndicator, View } from 'react-native'

import { useLingui } from '@lingui/react/macro'

import { StateView } from '@/components/state-view'
import { Txt } from '@/components/text'
import { Banner } from '@/features/bots/parts'
import { useTheme } from '@/theme/use-theme'

type Props = {
  title: string | undefined
  error: string | null
  isChanged: boolean
  sending: boolean
  onRetry: () => void
  children: ReactNode
}

export function LookBody({ title, error, isChanged, sending, onRetry, children }: Props) {
  const theme = useTheme()
  const { t } = useLingui()
  if (title === undefined)
    return (
      <View style={{ height: 320 }}>
        {error === null ? (
          <StateView loading message={t`Looking at what is there…`} />
        ) : (
          <StateView title={t`Not possible now`} message={error} action={{ label: t`Try again`, onPress: onRetry }} />
        )}
      </View>
    )
  return (
    <View style={{ paddingHorizontal: 20, gap: 16 }}>
      {isChanged ? (
        <Banner icon='warning'>{t`Something changed since you looked, so nothing was done. Look again.`}</Banner>
      ) : null}
      <Txt variant='stateTitle' weight='semibold' showsHidden accessibilityRole='header'>
        {title}
      </Txt>
      {children}
      {sending ? <ActivityIndicator color={theme.textSecondary} /> : null}
    </View>
  )
}
