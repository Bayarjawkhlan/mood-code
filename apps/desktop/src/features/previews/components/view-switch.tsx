import { Trans, useLingui } from '@lingui/react/macro'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { FILE_VIEWS } from '../constants'
import { hasBothViews } from '../detect'
import { chooseView, useFileView } from '../view-mode'

export const ViewSwitch = ({ path }: { path: string }) => {
  const { t } = useLingui()
  const view = useFileView(path)

  const handleChange = (picked: string) => {
    const next = FILE_VIEWS.find((known) => known === picked)
    if (next) chooseView(path, next)
  }

  if (!hasBothViews(path)) return null
  return (
    <div className='flex shrink-0 items-center border-b px-2'>
      <ToggleGroup
        type='single'
        size='sm'
        spacing={0}
        value={view}
        onValueChange={handleChange}
        aria-label={t`How to show the file`}
      >
        <ToggleGroupItem value='rendered' className='h-6 px-2 text-[11.5px]'>
          <Trans>Preview</Trans>
        </ToggleGroupItem>
        <ToggleGroupItem value='code' className='h-6 px-2 text-[11.5px]'>
          <Trans>Code</Trans>
        </ToggleGroupItem>
      </ToggleGroup>
    </div>
  )
}
