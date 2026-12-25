import { useCallback, useEffect, useState } from 'react'

import { ActivityIndicator, View } from 'react-native'

import { plural } from '@lingui/core/macro'
import { useLingui } from '@lingui/react/macro'
import type { ChangesView, JobCommit, JobDetail } from '@mood-code/protocol'
import { router } from 'expo-router'

import { Button } from '@/components/button'
import { Txt } from '@/components/text'
import { errorMessage, request } from '@/connection/session'
import { MoreRow, SectionTitle } from '@/features/bots/parts'
import { ChangeRow } from '@/features/git/change-row'
import { LineCounts } from '@/features/git/line-counts'
import { CommitLines } from '@/features/jobs/look-parts'
import { SLOW_TIMEOUT_MS } from '@/features/jobs/request'
import { useTheme } from '@/theme/use-theme'

const FILES_SHOWN = 8

type Loaded = { changes: ChangesView; commits: JobCommit[]; commit: string }

// Asked again whenever the job's own numbers move, which is when its work did.
export function JobChanges({ detail }: { detail: JobDetail }) {
  const theme = useTheme()
  const { t } = useLingui()
  const { card, handIn } = detail
  const { id, added, removed } = card
  const stamp = `${added}:${removed}:${handIn?.at ?? 0}:${card.column}`
  const [loaded, setLoaded] = useState<Loaded | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [attempt, setAttempt] = useState(0)
  const [open, setOpen] = useState(false)

  useEffect(() => {
    let live = true
    request({ type: 'getJobChanges', jobId: id }, SLOW_TIMEOUT_MS).then(
      (result) => {
        if (!live) return
        setLoaded(result)
        setError(null)
      },
      (failure: unknown) => {
        if (live) setError(errorMessage(failure))
      }
    )
    return () => {
      live = false
    }
  }, [id, stamp, attempt])

  const commit = loaded?.commit
  const openFile = useCallback(
    (path: string) => {
      if (commit !== undefined) router.push({ pathname: '/job/[jobId]/diff', params: { jobId: id, commit, path } })
    },
    [commit, id]
  )

  if (!loaded)
    return (
      <>
        <SectionTitle title={t`Changed files`} />
        <View style={{ paddingHorizontal: 17, paddingVertical: 8, gap: 10 }}>
          {error === null ? (
            <ActivityIndicator color={theme.textSecondary} />
          ) : (
            <>
              <Txt variant='meta' tone='secondary' selectable>
                {error}
              </Txt>
              <Button label={t`Try again`} onPress={() => setAttempt((count) => count + 1)} />
            </>
          )}
        </View>
      </>
    )

  const { changes, commits } = loaded
  const { files, total, omitted } = changes
  const shown = open ? files : files.slice(0, FILES_SHOWN)
  const hidden = files.length - shown.length
  return (
    <>
      <SectionTitle
        title={t`Changed files`}
        count={total}
        trailing={<LineCounts added={changes.added} removed={changes.removed} />}
      />
      {total === 0 ? (
        <Txt variant='meta' tone='secondary' style={{ paddingHorizontal: 17 }}>
          {t`Nothing differs from where it began.`}
        </Txt>
      ) : null}
      {shown.map((file, index) => (
        <ChangeRow key={file.path} file={file} last={index === shown.length - 1} onPress={openFile} />
      ))}
      {hidden > 0 || open ? (
        <MoreRow
          label={open ? t`Show fewer` : t`${plural(hidden, { one: 'Show # more file', other: 'Show # more files' })}`}
          open={open}
          onPress={() => setOpen((current) => !current)}
        />
      ) : null}
      {omitted > 0 ? (
        <Txt variant='caption' tone='secondary' style={{ paddingHorizontal: 17, paddingTop: 6 }}>
          {t`${plural(omitted, { one: '# more file is only listed on the computer.', other: '# more files are only listed on the computer.' })}`}
        </Txt>
      ) : null}
      {commits.length > 0 ? (
        <>
          <SectionTitle title={t`Commits`} count={commits.length} />
          <View style={{ paddingHorizontal: 17 }}>
            <CommitLines commits={commits} total={commits.length} />
          </View>
        </>
      ) : null}
    </>
  )
}
