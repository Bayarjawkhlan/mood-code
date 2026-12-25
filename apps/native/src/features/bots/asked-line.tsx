import { View } from 'react-native'

import { useLingui } from '@lingui/react/macro'
import { withHiddenNamed } from '@mood-code/protocol/hidden'

import { Icon, type IconName } from '@/components/icon'
import { Txt } from '@/components/text'
import { accessLabel, askerText } from '@/features/bots/labels'
import type { AskedFor } from '@/features/bots/utils'
import { useTheme } from '@/theme/use-theme'

export function AskedFact({ icon, text, color }: { icon: IconName; text: string; color: string }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5, flexShrink: 1 }}>
      <Icon name={icon} size={13} color={color} />
      <Txt variant='caption' showsHidden color={color} style={{ flexShrink: 1 }}>
        {text}
      </Txt>
    </View>
  )
}

export function AskedLine({ request, access }: AskedFor) {
  const theme = useTheme()
  const { t } = useLingui()
  const isUnknown = request === 'unknown'
  const level = access === null ? null : accessLabel(t, access)
  const asker = isUnknown ? t`It is not known who asked` : askerText(t, request)
  const runs = level === null ? t`Its access could not be read` : t`Runs with ${level}`
  const icon = isUnknown ? 'warning' : request !== null && request.requester === null ? 'automation' : 'person'
  return (
    <View
      accessible
      accessibilityLabel={withHiddenNamed(`${asker}, ${runs}`)}
      style={{ flexDirection: 'row', flexWrap: 'wrap', columnGap: 14, rowGap: 4 }}
    >
      <AskedFact icon={icon} text={asker} color={isUnknown ? theme.warning : theme.text} />
      <AskedFact
        icon='shield'
        text={runs}
        color={access === 'full' || access === null ? theme.warning : theme.textSecondary}
      />
    </View>
  )
}
