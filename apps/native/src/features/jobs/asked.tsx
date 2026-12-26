import { View } from 'react-native'

import { useLingui } from '@lingui/react/macro'
import type { JobAsker } from '@mood-code/protocol'
import { withHiddenNamed } from '@mood-code/protocol/hidden'

import { AskedFact } from '@/features/bots/asked-line'
import { accessLabel } from '@/features/bots/labels'
import { useTheme } from '@/theme/use-theme'

type Props = { askedBy: JobAsker | null; textBy: string | null }

// The desktop names the writer only when nobody else asked, and so does this.
export function JobAsked({ askedBy, textBy }: Props) {
  const theme = useTheme()
  const { t } = useLingui()
  if (askedBy === null && textBy === null) return null
  if (askedBy === null) return <AskedFact icon='pencil' text={t`Its text is by ${textBy}`} color={theme.text} />
  const { name, access } = askedBy
  const level = accessLabel(t, access)
  const asker = t`Asked for by ${name}`
  const runs = t`Runs with ${level}`
  return (
    <View
      accessible
      accessibilityLabel={withHiddenNamed(`${asker}, ${runs}`)}
      style={{ flexDirection: 'row', flexWrap: 'wrap', columnGap: 14, rowGap: 4 }}
    >
      <AskedFact icon='person' text={asker} color={theme.text} />
      <AskedFact icon='shield' text={runs} color={access === 'full' ? theme.warning : theme.textSecondary} />
    </View>
  )
}
