import { useLingui } from '@lingui/react/macro'
import { IconButton } from '@/features/shortcuts/components/icon-button'
import type { LocationKey } from '@/features/workspace/types'
import { SquareCodeIcon } from 'lucide-react'
import { openIdeWindowFor } from '../utils'

export const OpenIdeWindowButton = ({ locationKey }: { locationKey: LocationKey }) => {
  const { t } = useLingui()

  return (
    <IconButton
      label={t`Open IDE window`}
      command='view.openIdeWindow'
      side='top'
      size='icon-xs'
      onClick={() => openIdeWindowFor(locationKey)}
    >
      <SquareCodeIcon />
    </IconButton>
  )
}
