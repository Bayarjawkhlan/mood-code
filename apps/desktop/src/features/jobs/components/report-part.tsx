import { Trans, useLingui } from '@lingui/react/macro'
import { save } from '@tauri-apps/plugin-dialog'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { PLAIN_FORMAT } from '@/features/files/text'
import { IssueMarkdown } from '@/features/issues/components/issue-markdown'
import { copyToClipboard } from '@/features/sidebar/utils'
import { useWorkspace } from '@/features/workspace/store'
import { ipc } from '@/lib/ipc'
import { errorText } from '../now'
import type { Job } from '../types'
import { addFollowUps } from '../utils'
import { DetailPart } from './detail-part'

const fileNameOf = (title: string) => {
  const words = title.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? ['report']
  return `${words.join('-').slice(0, 60)}.md`
}

type Read = { at: number; text: string } | { at: number; error: string }

export const ReportPart = ({ job }: { job: Job }) => {
  const { t } = useLingui()
  const root = useWorkspace((state) => state.projects.find((project) => project.id === job.projectId)?.path)

  const jobId = job.id
  const at = job.report?.at ?? null
  const [read, setRead] = useState<Read | null>(null)

  useEffect(() => {
    if (at === null) return
    let isCurrent = true
    ipc.jobReportRead(jobId).then(
      (text) => isCurrent && setRead({ at, text }),
      (error: unknown) => isCurrent && setRead({ at, error: errorText(error) })
    )
    return () => {
      isCurrent = false
    }
  }, [jobId, at])

  if (at === null) return null
  const shown = read?.at === at ? read : null
  const text = shown && 'text' in shown ? shown.text : null
  const followUps = (job.handIn ?? job.lastHandIn)?.followUps ?? []

  const handleSave = async () => {
    if (text === null) return
    const name = fileNameOf(job.title)
    try {
      const path = await save({ defaultPath: root ? `${root}/${name}` : name, title: t`Save the report` })
      if (path === null) return
      await ipc.writeFile(path, text, PLAIN_FORMAT, { type: 'any' })
      toast.success(t`Report saved`, { description: path })
    } catch (error) {
      toast.error(t`Could not save the report`, { description: errorText(error) })
    }
  }

  return (
    <DetailPart title={t`Report`}>
      {text !== null ? (
        <IssueMarkdown text={text} />
      ) : shown && 'error' in shown ? (
        <p className='text-warn'>
          <Trans>The report could not be read: {shown.error}</Trans>
        </p>
      ) : (
        <p className='text-muted-foreground'>
          <Trans>Reading the report…</Trans>
        </p>
      )}
      <div className='flex flex-wrap gap-1.5'>
        <Button size='xs' variant='outline' disabled={text === null} onClick={() => void handleSave()}>
          <Trans>Save to project…</Trans>
        </Button>
        <Button
          size='xs'
          variant='outline'
          disabled={text === null}
          onClick={() => text !== null && void copyToClipboard(text, t`Report`)}
        >
          <Trans>Copy</Trans>
        </Button>
        {followUps.length === 0 ? null : (
          <Button
            size='xs'
            variant='outline'
            title={t`Makes a job of each follow-up`}
            onClick={() => addFollowUps(job, followUps)}
          >
            <Trans>Add as jobs</Trans>
          </Button>
        )}
      </div>
    </DetailPart>
  )
}
