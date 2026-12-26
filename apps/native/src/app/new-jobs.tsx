import { useState } from 'react'

import { Pressable, TextInput, View } from 'react-native'

import { plural } from '@lingui/core/macro'
import { useLingui } from '@lingui/react/macro'
import { type ListedJob, MAX_JOB_LIST_CHARS } from '@mood-code/protocol'
import * as Clipboard from 'expo-clipboard'
import { router } from 'expo-router'

import { Button } from '@/components/button'
import { GroupCard } from '@/components/grouped'
import { Icon } from '@/components/icon'
import { Txt } from '@/components/text'
import { request } from '@/connection/session'
import { type AfterAdd, addJobs } from '@/features/jobs/actions'
import { ProjectChoice } from '@/features/jobs/form-fields'
import { Field, Setting } from '@/features/jobs/form-parts'
import { FormSheet } from '@/features/jobs/form-sheet'
import { type ListRow, listInputs, listRows } from '@/features/jobs/list'
import { tellFailure } from '@/features/jobs/request'
import { Label } from '@/features/jobs/sheet'
import { useJobOptions } from '@/features/jobs/use-options'
import { useBusy } from '@/lib/use-busy'
import { useConnection } from '@/stores/connection'
import { FONTS } from '@/theme/fonts'
import { HAIRLINE, RADIUS } from '@/theme/identity'
import { useTheme } from '@/theme/use-theme'

let kept = ''

function RowCard({ row, onChange }: { row: ListRow; onChange: (patch: Partial<ListRow>) => void }) {
  const theme = useTheme()
  const { t } = useLingui()
  const { title, picked, job } = row
  const extra = [
    job.description === '' ? null : job.description,
    job.doneWhen.length > 0
      ? t`${plural(job.doneWhen.length, { one: '# point to be done', other: '# points to be done' })}`
      : null
  ].filter((part) => part !== null)
  return (
    <View style={{ flexDirection: 'row', alignItems: 'flex-start' }}>
      <Pressable
        onPress={() => onChange({ picked: !picked })}
        accessibilityRole='checkbox'
        accessibilityState={{ checked: picked }}
        accessibilityLabel={title}
        style={{ width: 46, height: 46, alignItems: 'center', justifyContent: 'center' }}
      >
        <Icon name={picked ? 'checkCircleFill' : 'circle'} size={21} color={picked ? theme.tint : theme.textTertiary} />
      </Pressable>
      <View style={{ flex: 1, marginLeft: -12, paddingBottom: extra.length > 0 ? 10 : 0 }}>
        <Field plain label={t`Title`} value={title} onChangeText={(text) => onChange({ title: text })} />
        {extra.map((part) => (
          <Txt key={part} variant='caption' tone='secondary' numberOfLines={3} style={{ paddingHorizontal: 14 }}>
            {part}
          </Txt>
        ))}
      </View>
    </View>
  )
}

export default function NewJobsSheet() {
  const theme = useTheme()
  const { t } = useLingui()
  const connected = useConnection((state) => state.status.kind === 'connected')
  const [text, setText] = useState(kept)
  const [rows, setRows] = useState<ListRow[] | null>(null)
  const [chosen, setChosen] = useState<string | null>(null)
  const options = useJobOptions(chosen)
  const projectId = chosen ?? options.projectId
  const [busy, run] = useBusy()

  const change = (next: string) => {
    kept = next
    setText(next)
  }
  const paste = async () => {
    const pasted = await Clipboard.getStringAsync()
    if (pasted) change(pasted.slice(0, MAX_JOB_LIST_CHARS))
  }
  const read = async () => {
    try {
      const { jobs }: { jobs: ListedJob[] } = await request({ type: 'readJobList', text })
      setRows(listRows(jobs))
    } catch (error) {
      await tellFailure(t`Could not read the list`, error)
    }
  }
  const inputs = rows ? listInputs(rows, projectId) : []
  const count = inputs.length
  const add = (after: AfterAdd) => async () => {
    if ((await addJobs(inputs, after)) === null) return
    kept = ''
    router.back()
  }

  if (!rows)
    return (
      <FormSheet
        title={t`Paste a list`}
        footer={
          <Button
            label={t`Read the list`}
            kind='primary'
            grow
            disabled={!connected || busy || text.trim() === ''}
            onPress={() => run(read)}
          />
        }
      >
        <View style={{ paddingHorizontal: 17, gap: 12 }}>
          <Txt variant='meta' tone='secondary' style={{ paddingHorizontal: 6 }}>
            {t`One job for each item of the list. You see them before they are added.`}
          </Txt>
          <TextInput
            value={text}
            onChangeText={change}
            multiline
            autoFocus
            maxLength={MAX_JOB_LIST_CHARS}
            textAlignVertical='top'
            accessibilityLabel={t`The list`}
            placeholder={t`- Dark mode for the settings page\n- Faster search`}
            placeholderTextColor={theme.textTertiary}
            selectionColor={theme.tint}
            style={{
              minHeight: 180,
              maxHeight: 320,
              padding: 14,
              borderRadius: RADIUS,
              borderWidth: HAIRLINE,
              borderColor: theme.line,
              backgroundColor: theme.surfaceGroup,
              color: theme.text,
              fontFamily: FONTS.regular,
              fontSize: 17
            }}
          />
          <Button label={t`Paste from the clipboard`} grow onPress={() => void paste()} />
        </View>
      </FormSheet>
    )

  return (
    <FormSheet
      title={t`Check the jobs`}
      footer={
        <>
          <Button
            label={t`${plural(count, { one: 'Add # and queue it', other: 'Add # and queue them' })}`}
            kind='primary'
            grow
            disabled={!connected || busy || count === 0}
            onPress={() => run(add('queue'))}
          />
          <Button
            label={t`${plural(count, { one: 'Add # to Pending', other: 'Add # to Pending' })}`}
            grow
            disabled={!connected || busy || count === 0}
            onPress={() => run(add('nothing'))}
          />
          <Button label={t`Back to the list`} grow onPress={() => setRows(null)} />
        </>
      }
    >
      <GroupCard>
        <Setting label={t`Project`} trailing={<ProjectChoice projectId={projectId} onChoose={setChosen} />} />
      </GroupCard>
      <Label>{t`${plural(rows.length, { one: '# job found', other: '# jobs found' })}`}</Label>
      {rows.length === 0 ? (
        <Txt variant='meta' tone='secondary' style={{ paddingHorizontal: 23 }}>
          {t`There is no item in this text. Start each job with a dash or a number.`}
        </Txt>
      ) : (
        <GroupCard>
          {rows.map((row, index) => (
            <View key={row.key}>
              <RowCard
                row={row}
                onChange={(patch) => setRows(rows.map((one) => (one.key === row.key ? { ...one, ...patch } : one)))}
              />
              {index < rows.length - 1 ? (
                <View style={{ height: 0.5, backgroundColor: theme.separator, marginLeft: 46 }} />
              ) : null}
            </View>
          ))}
        </GroupCard>
      )}
    </FormSheet>
  )
}
