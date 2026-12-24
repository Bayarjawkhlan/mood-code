import { Segmented } from '@/components/segmented'
import { useSettings } from '@/features/settings/store'
import { SCHEME_OPTIONS } from '../constants'
import { chooseScheme, schemeChoice } from '../scheme'

type SchemeControlProps = { labelledBy: string; describedBy: string }

export const SchemeControl = ({ labelledBy, describedBy }: SchemeControlProps) => {
  const choice = useSettings(schemeChoice)

  return (
    <Segmented
      labelledBy={labelledBy}
      describedBy={describedBy}
      value={choice}
      options={SCHEME_OPTIONS}
      onChange={chooseScheme}
    />
  )
}
