import { Trans } from '@lingui/react/macro'
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { canBeReadOnly } from '@/features/jobs/helpers'
import { useProviders } from '@/features/models/store'
import { AgentLogo } from '@/features/threads/components/agent-logo'
import { useSettings } from '../store'
import { WriterModelSelect } from './writer-select'

const BUILDER = 'builder'

type JobReviewerSelectProps = { id: string; describedBy: string }

export const JobReviewerSelect = ({ id, describedBy }: JobReviewerSelectProps) => {
  const jobReviewer = useSettings((state) => state.jobReviewer)
  const update = useSettings((state) => state.update)
  const instances = useProviders((state) => state.instances)

  const able = instances.filter((instance) => instance.enabled && canBeReadOnly(instance.kind))
  const isGone = jobReviewer !== '' && able.every((instance) => instance.id !== jobReviewer)
  return (
    <Select
      value={jobReviewer || BUILDER}
      onValueChange={(value) => update({ jobReviewer: value === BUILDER ? '' : value, jobReviewerModel: '' })}
    >
      <SelectTrigger id={id} aria-describedby={describedBy} className='w-52 text-[13px]'>
        <SelectValue />
      </SelectTrigger>
      <SelectContent position='popper' align='end'>
        <SelectGroup>
          <SelectItem value={BUILDER} className='text-[13px]'>
            <Trans>The builder’s own model</Trans>
          </SelectItem>
          {isGone ? (
            <SelectItem value={jobReviewer} className='text-[13px]'>
              <Trans>A connection that is gone</Trans>
            </SelectItem>
          ) : null}
          {able.map((instance) => (
            <SelectItem key={instance.id} value={instance.id} className='text-[13px]'>
              <AgentLogo agent={instance.kind} icon={instance.icon} />
              {instance.displayName}
            </SelectItem>
          ))}
        </SelectGroup>
      </SelectContent>
    </Select>
  )
}

export const JobReviewerModelSelect = ({ id, describedBy }: JobReviewerSelectProps) => {
  const jobReviewer = useSettings((state) => state.jobReviewer)
  const jobReviewerModel = useSettings((state) => state.jobReviewerModel)
  const update = useSettings((state) => state.update)
  const instance = useProviders((state) => state.instances.find((candidate) => candidate.id === jobReviewer))

  return (
    <WriterModelSelect
      id={id}
      describedBy={describedBy}
      instance={instance}
      isLocked={!instance}
      cheapestLabel={instance ? <Trans>Its usual model</Trans> : <Trans>The builder’s own model</Trans>}
      model={jobReviewerModel}
      onPick={(model) => update({ jobReviewerModel: model })}
    />
  )
}
