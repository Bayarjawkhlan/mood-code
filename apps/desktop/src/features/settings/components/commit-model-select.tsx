import { Trans } from '@lingui/react/macro'
import { useProviders } from '@/features/models/store'
import { CHEAPEST_MODEL } from '../constants'
import { useSettings } from '../store'
import { commitInstanceOf, commitProvider } from '../utils'
import { WriterModelSelect } from './writer-select'

type CommitModelSelectProps = { id: string; describedBy: string }

export const CommitModelSelect = ({ id, describedBy }: CommitModelSelectProps) => {
  const commitAgent = useSettings((state) => state.commitAgent)
  const defaultAgent = useSettings((state) => state.defaultAgent)
  const commitModel = useSettings((state) => state.commitModel)
  const commitInstance = useSettings((state) => state.commitInstance)
  const update = useSettings((state) => state.update)
  const provider = commitProvider(commitAgent, defaultAgent)
  const instance = useProviders((state) => commitInstanceOf(provider, commitInstance, state.instances))

  return (
    <WriterModelSelect
      id={id}
      describedBy={describedBy}
      instance={instance}
      isLocked={commitAgent === 'default'}
      cheapestLabel={<Trans>Cheapest ({CHEAPEST_MODEL[provider]})</Trans>}
      model={commitModel}
      onPick={(model) => update({ commitModel: model })}
    />
  )
}
