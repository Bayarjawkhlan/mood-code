import { Trans } from '@lingui/react/macro'
import { titleWriterPatch } from '../helper-accounts'
import { useSettings } from '../store'
import { WriterAgentSelect } from './writer-select'

type TitleAgentSelectProps = { id: string; describedBy: string }

export const TitleAgentSelect = ({ id, describedBy }: TitleAgentSelectProps) => {
  const titleAgent = useSettings((state) => state.titleAgent)
  const titleInstance = useSettings((state) => state.titleInstance)
  const update = useSettings((state) => state.update)

  return (
    <WriterAgentSelect
      id={id}
      describedBy={describedBy}
      agent={titleAgent}
      instanceId={titleInstance}
      defaultLabel={<Trans>The thread’s own account</Trans>}
      onPick={(instance) => update(titleWriterPatch(instance))}
    />
  )
}
