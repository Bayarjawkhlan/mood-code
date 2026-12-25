import { View } from 'react-native'

import { useLingui } from '@lingui/react/macro'

import { Icon, type IconName } from '@/components/icon'
import { Txt } from '@/components/text'
import { accessLabel, askerText } from '@/features/bots/labels'
import type { AskedFor } from '@/features/bots/utils'
import { useTheme } from '@/theme/use-theme'

export function AskedFact({ icon, text, color }: { icon: IconName; text: string; color: string }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5, flexShrink: 1 }}>
      <Icon name={icon} size={13} color={color} />
      <Txt variant='caption' color={color} style={{ flexShrink: 1 }}>
        {text}
      </Txt>
    </View>
  )
}

export function AskedLine({ request, access }: AskedFor) {
  const theme = useTheme()
  const { t } = useLingui()
  const level = accessLabel(t, access)
  const isTrigger = request !== null && request.requester === null
  const asker = askerText(t, request)
  const runs = t`Runs with ${level}`
  return (
    <View
      accessible
      accessibilityLabel={`${asker}, ${runs}`}
      style={{ flexDirection: 'row', flexWrap: 'wrap', columnGap: 14, rowGap: 4 }}
    >
      <AskedFact icon={isTrigger ? 'automation' : 'person'} text={asker} color={theme.text} />
      <AskedFact icon='shield' text={runs} color={access === 'full' ? theme.warning : theme.textSecondary} />
    </View>
  )
}
