import { useMemo } from 'react'

import { FlatList, View } from 'react-native'

import { useLingui } from '@lingui/react/macro'
import * as Clipboard from 'expo-clipboard'
import * as Haptics from 'expo-haptics'
import { useLocalSearchParams } from 'expo-router'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { GlassCircle } from '@/components/glass'
import { ScreenHeader, useHeaderInset } from '@/components/screen-header'
import { StateView } from '@/components/state-view'
import { Txt } from '@/components/text'
import { useJobDetail } from '@/features/jobs/use-job'
import { useJobs } from '@/stores/jobs'
import { useTheme } from '@/theme/use-theme'

// The newest line first and the list turned over, so it opens at the end, where the failure is.
export default function JobOutputScreen() {
  const theme = useTheme()
  const { t } = useLingui()
  const insets = useSafeAreaInsets()
  const headerInset = useHeaderInset()
  const { jobId } = useLocalSearchParams<{ jobId: string }>()
  const check = useJobDetail(jobId)?.check
  const error = useJobs((state) => state.detailErrors[jobId])
  const output = check?.output ?? ''
  const lines = useMemo(() => (output === '' ? [] : output.trimEnd().split('\n').reverse()), [output])

  const copy = () => {
    void Clipboard.setStringAsync(output)
    void Haptics.selectionAsync()
  }

  return (
    <View style={{ flex: 1, backgroundColor: theme.surfaceCode }}>
      {lines.length === 0 ? (
        <View style={{ flex: 1, paddingTop: headerInset }}>
          {check || error ? (
            <StateView title={t`No output`} message={error ?? t`The check wrote nothing.`} />
          ) : (
            <StateView loading message={t`Loading the output…`} />
          )}
        </View>
      ) : (
        <FlatList
          inverted
          data={lines}
          keyExtractor={(_, index) => String(lines.length - index)}
          renderItem={({ item }) => (
            <Txt variant='codeSmall' mono selectable style={{ paddingHorizontal: 13, lineHeight: 18 }}>
              {item || ' '}
            </Txt>
          )}
          initialNumToRender={50}
          contentContainerStyle={{ paddingBottom: headerInset + 10, paddingTop: insets.bottom + 20 }}
          ListFooterComponent={
            check?.outputTruncated ? (
              <Txt variant='caption' tone='secondary' style={{ padding: 13 }}>
                {t`Only the end is here. See the rest on the computer.`}
              </Txt>
            ) : undefined
          }
        />
      )}
      <ScreenHeader
        title={t`Output of the check`}
        subtitle={check?.command ?? undefined}
        right={output === '' ? undefined : <GlassCircle icon='copy' label={t`Copy the output`} onPress={copy} />}
      />
    </View>
  )
}
