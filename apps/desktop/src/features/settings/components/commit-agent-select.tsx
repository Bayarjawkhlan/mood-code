import { Trans } from '@lingui/react/macro'
import { commitWriterPatch } from '../helper-accounts'
import { useSettings } from '../store'
import { WriterAgentSelect } from './writer-select'

type CommitAgentSelectProps = { id: string; describedBy: string }

export const CommitAgentSelect = ({ id, describedBy }: CommitAgentSelectProps) => {
  const commitAgent = useSettings((state) => state.commitAgent)
  const commitInstance = useSettings((state) => state.commitInstance)
  const update = useSettings((state) => state.update)

  return (
    <WriterAgentSelect
      id={id}
      describedBy={describedBy}
      agent={commitAgent}
      instanceId={commitInstance}
      defaultLabel={<Trans>Default agent</Trans>}
      onPick={(instance) => update(commitWriterPatch(instance))}
    />
  )
}
