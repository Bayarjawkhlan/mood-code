import type { ReactNode } from 'react'

import { View } from 'react-native'

import { plural } from '@lingui/core/macro'
import { useLingui } from '@lingui/react/macro'
import type { JobCommit, JobLookLine, JobProof, JobRef, JobResultState } from '@mood-code/protocol'

import { Icon, type IconName } from '@/components/icon'
import { Txt } from '@/components/text'
import { LineCounts } from '@/features/git/line-counts'
import { HAIRLINE, RADIUS } from '@/theme/identity'
import type { Palette } from '@/theme/palette'
import { useTheme } from '@/theme/use-theme'

const COMMITS_SHOWN = 6

export function Chevron() {
  const theme = useTheme()
  return <Icon name='chevronRight' size={13} color={theme.chevron} weight='semibold' />
}

export function LookLines({ lines }: { lines: readonly JobLookLine[] }) {
  const theme = useTheme()
  return (
    <View style={{ gap: 9 }}>
      {lines.map(({ text, warn }, index) => (
        <View key={index} style={{ flexDirection: 'row', gap: 9 }}>
          {warn ? <Icon name='warning' size={15} color={theme.warn} style={{ marginTop: 3 }} /> : null}
          <Txt color={warn ? theme.warn : theme.text} selectable showsHidden style={{ flex: 1 }}>
            {text}
          </Txt>
        </View>
      ))}
    </View>
  )
}

export function Box({ title, children }: { title?: string; children: ReactNode }) {
  const theme = useTheme()
  return (
    <View
      style={{
        padding: 14,
        gap: 9,
        borderRadius: RADIUS,
        borderWidth: HAIRLINE,
        borderColor: theme.line,
        backgroundColor: theme.surfaceGroup
      }}
    >
      {title ? (
        <Txt variant='caption' weight='medium' tone='secondary' accessibilityRole='header'>
          {title}
        </Txt>
      ) : null}
      {children}
    </View>
  )
}

export function resultMark(theme: Palette, state: JobResultState): { icon: IconName; color: string } {
  switch (state) {
    case 'passed':
      return { icon: 'check', color: theme.success }
    case 'failed':
      return { icon: 'close', color: theme.danger }
    case 'old':
      return { icon: 'clock', color: theme.warn }
    case 'missing':
      return { icon: 'minus', color: theme.textSecondary }
  }
}

function ResultLine({ state, text }: { state: JobResultState; text: string }) {
  const theme = useTheme()
  const { icon, color } = resultMark(theme, state)
  return (
    <View style={{ flexDirection: 'row', gap: 9 }}>
      <Icon name={icon} size={14} color={color} weight='semibold' style={{ marginTop: 3 }} />
      <Txt variant='meta' showsHidden style={{ flex: 1 }}>
        {text}
      </Txt>
    </View>
  )
}

export function ProofBox({ proof, commits }: { proof: JobProof; commits?: number }) {
  const { t } = useLingui()
  const { check, checkText, review, reviewText, files, added, removed } = proof
  const fileText = t`${plural(files, { one: '# file', other: '# files' })}`
  const commitText = commits ? t`${plural(commits, { one: '# commit', other: '# commits' })}` : null
  return (
    <Box title={t`What it brings`}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
        <Txt variant='meta' style={{ flexShrink: 1 }}>
          {commitText === null ? fileText : `${commitText} · ${fileText}`}
        </Txt>
        <LineCounts added={added} removed={removed} />
      </View>
      {checkText ? <ResultLine state={check} text={checkText} /> : null}
      {reviewText ? <ResultLine state={review} text={reviewText} /> : null}
    </Box>
  )
}

export function CommitLines({ commits, total }: { commits: readonly JobCommit[]; total: number }) {
  const theme = useTheme()
  const { t } = useLingui()
  const more = total - Math.min(commits.length, COMMITS_SHOWN)
  return (
    <View style={{ gap: 6 }}>
      {commits.slice(0, COMMITS_SHOWN).map(({ commit, summary }) => (
        <View key={commit} style={{ flexDirection: 'row', gap: 9 }}>
          <Txt variant='caption' mono color={theme.textSecondary} style={{ paddingTop: 1 }}>
            {commit.slice(0, 7)}
          </Txt>
          <Txt variant='small' showsHidden numberOfLines={2} style={{ flex: 1 }}>
            {summary}
          </Txt>
        </View>
      ))}
      {more > 0 ? (
        <Txt variant='caption' tone='secondary'>
          {t`and ${more} more`}
        </Txt>
      ) : null}
    </View>
  )
}

export function JobNames({ jobs }: { jobs: readonly JobRef[] }) {
  return (
    <View style={{ gap: 4 }}>
      {jobs.map(({ jobId: id, title }) => (
        <Txt key={id} variant='small' showsHidden numberOfLines={2}>
          {title}
        </Txt>
      ))}
    </View>
  )
}

export function FileNames({ files }: { files: readonly string[] }) {
  return (
    <View style={{ gap: 4 }}>
      {files.map((file) => (
        <Txt key={file} variant='caption' mono showsHidden numberOfLines={2} ellipsizeMode='middle' selectable>
          {file}
        </Txt>
      ))}
    </View>
  )
}
