import { useState } from 'react'

import { View } from 'react-native'

import { useLingui } from '@lingui/react/macro'
import type { JobDetail } from '@mood-code/protocol'
import { router, useLocalSearchParams } from 'expo-router'

import { Button } from '@/components/button'
import { StateView } from '@/components/state-view'
import { Txt } from '@/components/text'
import { SLOW_TIMEOUT_MS } from '@/connection/once'
import { request } from '@/connection/session'
import { hasBegun } from '@/features/jobs/board'
import { type JobForm, formOf, jobEdit } from '@/features/jobs/form'
import { JobFormFields } from '@/features/jobs/form-fields'
import { FormSheet } from '@/features/jobs/form-sheet'
import { tellFailure } from '@/features/jobs/request'
import { CancelHeader } from '@/features/jobs/sheet'
import { useJobDetail } from '@/features/jobs/use-job'
import { useJobOptions } from '@/features/jobs/use-options'
import { useBusy } from '@/lib/use-busy'
import { useConnection } from '@/stores/connection'
import { useJobs } from '@/stores/jobs'

function EditForm({ detail }: { detail: JobDetail }) {
  const { t } = useLingui()
  const connected = useConnection((state) => state.status.kind === 'connected')
  // What the job was when the sheet opened, so a change made meanwhile on the computer is not undone.
  const [before] = useState(detail)
  const [form, setForm] = useState<JobForm>(() => formOf(detail))
  const options = useJobOptions(form.projectId)
  const [busy, run] = useBusy()
  const { id } = detail.card

  const edit = jobEdit(form, before)
  const save = async () => {
    if (!edit) return
    try {
      await request({ type: 'editJob', jobId: id, edit }, SLOW_TIMEOUT_MS)
      router.back()
    } catch (error) {
      await tellFailure(t`Not saved`, error)
    }
  }

  return (
    <FormSheet
      title={t`Edit job`}
      footer={
        <Button
          label={t`Save`}
          kind='primary'
          grow
          disabled={!connected || busy || edit === null || form.title.trim() === ''}
          onPress={() => run(save)}
        />
      }
    >
      {hasBegun(detail.card.stages) ? (
        <Txt variant='meta' tone='secondary' style={{ paddingHorizontal: 23, paddingBottom: 14 }}>
          {t`Its agent has read the old text. Write in the thread what it should do differently.`}
        </Txt>
      ) : null}
      <JobFormFields
        form={form}
        options={options}
        isNew={false}
        canEditText={!detail.descriptionTruncated}
        onChange={(patch) => setForm((current) => ({ ...current, ...patch }))}
      />
    </FormSheet>
  )
}

export default function EditJobSheet() {
  const { t } = useLingui()
  const { jobId } = useLocalSearchParams<{ jobId: string }>()
  const detail = useJobDetail(jobId)
  const error = useJobs((state) => state.detailErrors[jobId])
  if (detail) return <EditForm key={jobId} detail={detail} />
  return (
    <View style={{ flex: 1 }}>
      <CancelHeader title={t`Edit job`} />
      {error ? (
        <StateView title={t`Could not load the job`} message={error} />
      ) : (
        <StateView loading message={t`Loading the job…`} />
      )}
    </View>
  )
}
