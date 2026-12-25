import { useCallback, useEffect, useMemo, useState } from 'react'

import { FlatList, Share, View } from 'react-native'

import { useLingui } from '@lingui/react/macro'
import { useLocalSearchParams } from 'expo-router'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { GlassCircle } from '@/components/glass'
import { ScreenHeader, useHeaderInset } from '@/components/screen-header'
import { StateView } from '@/components/state-view'
import { Txt } from '@/components/text'
import { errorMessage, request } from '@/connection/session'
import { Markdown } from '@/features/chat/markdown'
import { SLOW_TIMEOUT_MS } from '@/features/jobs/request'
import { markdownChunks } from '@/lib/chunks'
import { useJobCard } from '@/stores/jobs'
import { useTheme } from '@/theme/use-theme'

export default function JobReportScreen() {
  const theme = useTheme()
  const { t } = useLingui()
  const insets = useSafeAreaInsets()
  const headerInset = useHeaderInset()
  const { jobId } = useLocalSearchParams<{ jobId: string }>()
  const card = useJobCard(jobId)
  const [report, setReport] = useState<{ text: string; truncated: boolean } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const chunks = useMemo(() => markdownChunks(report?.text ?? ''), [report])

  const load = useCallback(
    () =>
      request({ type: 'getJobReport', jobId }, SLOW_TIMEOUT_MS)
        .then(setReport)
        .catch((failure: unknown) => setError(errorMessage(failure))),
    [jobId]
  )

  useEffect(() => {
    void load()
  }, [load])

  const retry = () => {
    setError(null)
    void load()
  }

  return (
    <View style={{ flex: 1, backgroundColor: theme.background }}>
      {report ? (
        <FlatList
          data={chunks}
          keyExtractor={(_, index) => String(index)}
          renderItem={({ item }) => (
            <View style={{ paddingHorizontal: 17, paddingBottom: 9 }}>
              <Markdown text={item} />
            </View>
          )}
          initialNumToRender={4}
          contentContainerStyle={{ paddingTop: headerInset + 14, paddingBottom: insets.bottom + 28 }}
          ListEmptyComponent={
            <View style={{ height: 260 }}>
              <StateView title={t`The report is empty`} />
            </View>
          }
          ListFooterComponent={
            report.truncated ? (
              <Txt variant='caption' tone='secondary' style={{ textAlign: 'center', padding: 16 }}>
                {t`The report is cut short here. See the rest on the computer.`}
              </Txt>
            ) : undefined
          }
        />
      ) : (
        <View style={{ flex: 1, paddingTop: headerInset }}>
          {error === null ? (
            <StateView loading message={t`Loading the report…`} />
          ) : (
            <StateView
              title={t`Could not load the report`}
              message={error}
              action={{ label: t`Try again`, onPress: retry }}
            />
          )}
        </View>
      )}
      <ScreenHeader
        title={t`Report`}
        subtitle={card?.title}
        right={
          report ? (
            <GlassCircle
              icon='share'
              label={t`Share the report`}
              onPress={() => void Share.share({ message: report.text, title: card?.title })}
            />
          ) : undefined
        }
      />
    </View>
  )
}
