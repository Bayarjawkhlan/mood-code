import { View } from 'react-native'

import { useLingui } from '@lingui/react/macro'
import type { JobCheckInput } from '@mood-code/protocol'

import { Txt } from '@/components/text'
import { Box } from '@/features/jobs/look-parts'
import { useTheme } from '@/theme/use-theme'

export function CheckInputs({ inputs }: { inputs: readonly JobCheckInput[] }) {
  const theme = useTheme()
  const { t } = useLingui()
  if (inputs.length === 0) return null
  return (
    <Box title={t`What it changed for the check`}>
      {inputs.map(({ path, text, detail }) => (
        <View key={`${path}:${text}`} style={{ gap: 1 }}>
          <Txt variant='caption' mono numberOfLines={2} ellipsizeMode='middle' selectable>
            {path}
          </Txt>
          <Txt variant='small' color={theme.warn}>
            {text}
          </Txt>
          {detail ? (
            <Txt variant='caption' tone='secondary' selectable>
              {detail}
            </Txt>
          ) : null}
        </View>
      ))}
    </Box>
  )
}
