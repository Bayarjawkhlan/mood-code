import { useLingui } from '@lingui/react/macro'
import { baseName } from '@/features/files/paths'

const SHOWN = 4

export const FileNames = ({ paths }: { paths: ReadonlyArray<string> }) => {
  const { t } = useLingui()
  const names = paths.slice(0, SHOWN).map(baseName).join(', ')
  const more = paths.length - SHOWN
  return (
    <span className='break-words' title={paths.slice(0, 40).join('\n')}>
      {more > 0 ? t`${names} and ${more} more` : names}
    </span>
  )
}
