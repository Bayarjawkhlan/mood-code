import { useCallback, useRef } from 'react'

import { View } from 'react-native'

import { useLingui } from '@lingui/react/macro'
import * as Clipboard from 'expo-clipboard'
import * as Haptics from 'expo-haptics'
import { useLocalSearchParams } from 'expo-router'

import { GlassCircle } from '@/components/glass'
import { ScreenHeader } from '@/components/screen-header'
import { request } from '@/connection/session'
import { DiffBody } from '@/features/git/diff-body'
import { fileName } from '@/features/git/utils'
import { SLOW_TIMEOUT_MS } from '@/features/jobs/request'
import { useJobCard } from '@/stores/jobs'
import { jobNotesKey } from '@/stores/notes'
import { useTheme } from '@/theme/use-theme'

const NOTE_SCOPE = { scope: 'job' }

export default function JobDiffScreen() {
  const theme = useTheme()
  const { t } = useLingui()
  const { jobId, path = '', commit: given } = useLocalSearchParams<{ jobId: string; path: string; commit?: string }>()
  const card = useJobCard(jobId)
  // A note opens its file without a commit, so the job is asked where it is now.
  const commit = useRef(given)

  const load = useCallback(async () => {
    commit.current ??= (await request({ type: 'getJobChanges', jobId }, SLOW_TIMEOUT_MS)).commit
    return request({ type: 'getJobChangePatch', jobId, commit: commit.current, path }, SLOW_TIMEOUT_MS)
  }, [jobId, path])

  const copy = () => {
    void Clipboard.setStringAsync(path)
    void Haptics.selectionAsync()
  }

  return (
    <View style={{ flex: 1, backgroundColor: theme.surfaceCode }}>
      <DiffBody
        notesKey={jobNotesKey(jobId)}
        path={path}
        oldPath={null}
        noteScope={NOTE_SCOPE}
        canNote={card?.actions.includes('askChanges') === true}
        load={load}
      />
      <ScreenHeader
        title={fileName(path)}
        subtitle={path}
        right={<GlassCircle icon='copy' label={t`Copy path`} onPress={copy} />}
      />
    </View>
  )
}
