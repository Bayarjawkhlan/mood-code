import { Trans } from '@lingui/react/macro'
import { useProviders } from '@/features/models/store'
import { CHEAPEST_MODEL } from '../constants'
import { useSettings } from '../store'
import { commitInstanceOf } from '../utils'
import { WriterModelSelect } from './writer-select'

type TitleModelSelectProps = { id: string; describedBy: string }

export const TitleModelSelect = ({ id, describedBy }: TitleModelSelectProps) => {
  const titleAgent = useSettings((state) => state.titleAgent)
  const titleInstance = useSettings((state) => state.titleInstance)
  const titleModel = useSettings((state) => state.titleModel)
  const update = useSettings((state) => state.update)
  const instance = useProviders((state) =>
    titleAgent === 'default' ? undefined : commitInstanceOf(titleAgent, titleInstance, state.instances)
  )

  return (
    <WriterModelSelect
      id={id}
      describedBy={describedBy}
      instance={instance}
      isLocked={!instance}
      cheapestLabel={
        titleAgent === 'default' || !instance ? (
          <Trans>Small model</Trans>
        ) : (
          <Trans>Cheapest ({CHEAPEST_MODEL[titleAgent]})</Trans>
        )
      }
      model={titleModel}
      onPick={(model) => update({ titleModel: model })}
    />
  )
}
