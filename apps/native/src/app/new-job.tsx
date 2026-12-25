import { useEffect, useRef, useState } from 'react'

import { useLingui } from '@lingui/react/macro'
import { router, useLocalSearchParams } from 'expo-router'

import { Button } from '@/components/button'
import { type AfterAdd, addJobs } from '@/features/jobs/actions'
import { type JobForm, emptyForm, jobInput } from '@/features/jobs/form'
import { JobFormFields } from '@/features/jobs/form-fields'
import { FormSheet } from '@/features/jobs/form-sheet'
import { useJobOptions } from '@/features/jobs/use-options'
import { openJob } from '@/lib/open-thread'
import { useBusy } from '@/lib/use-busy'
import { useConnection } from '@/stores/connection'

// What was typed stays when the sheet is swept away before the job is added.
let kept: JobForm | null = null

const isEmpty = ({ title, text, points, images }: JobForm) =>
  title.trim() === '' && text.trim() === '' && points.length === 0 && images.length === 0

export default function NewJobSheet() {
  const { t } = useLingui()
  const { projectId: given } = useLocalSearchParams<{ projectId?: string }>()
  const connected = useConnection((state) => state.status.kind === 'connected')
  const [form, setForm] = useState<JobForm>(() => kept ?? emptyForm(given ?? null))
  const options = useJobOptions(form.projectId)
  const [busy, run] = useBusy()
  const last = useRef(form)

  // The desktop's usual project, until one is picked.
  const shown = form.projectId === null && options.projectId !== null ? { ...form, projectId: options.projectId } : form
  useEffect(() => {
    last.current = shown
  })
  useEffect(
    () => () => {
      kept = isEmpty(last.current) ? null : last.current
    },
    []
  )

  const add = (after: AfterAdd) => async () => {
    const jobIds = await addJobs([jobInput(shown)], after)
    if (!jobIds) return
    const cleared = emptyForm(shown.projectId)
    last.current = cleared
    setForm(cleared)
    router.back()
    const [jobId] = jobIds
    if (jobId !== undefined && after === 'nothing') openJob(jobId)
  }

  const canAdd = connected && !busy && form.title.trim() !== ''
  return (
    <FormSheet
      title={t`New job`}
      footer={
        <>
          <Button label={t`Add and queue`} kind='primary' grow disabled={!canAdd} onPress={() => run(add('queue'))} />
          <Button label={t`Add to Pending`} grow disabled={!canAdd} onPress={() => run(add('nothing'))} />
        </>
      }
    >
      <JobFormFields
        form={shown}
        options={options}
        isNew
        onChange={(patch) => setForm((current) => ({ ...current, ...patch }))}
      />
    </FormSheet>
  )
}
