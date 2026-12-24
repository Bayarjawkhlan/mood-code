import { plural } from '@lingui/core/macro'
import { useLingui } from '@lingui/react/macro'
import { OpenInOneEditor } from '@/features/excerpts/components/open-in-one-editor'
import { openPlaces, placesTitle } from '@/features/excerpts/sources'
import { listAgain } from '@/features/navigation/places-list'
import { IconTooltip } from '@/features/shortcuts/components/icon-button'
import { ArrowLeftIcon, RefreshCwIcon } from 'lucide-react'
import { useSearch } from '../store'
import type { PlacesList } from '../types'

export const PlacesHeader = ({ places }: { places: PlacesList }) => {
  const { t } = useLingui()
  const setPlaces = useSearch((state) => state.setPlaces)

  const count = places.files.reduce((total, file) => total + file.count, 0)
  const title = placesTitle(places)
  const results = plural(count, { one: '# place', other: '# places' })
  const files = plural(places.files.length, { one: '# file', other: '# files' })
  return (
    <div className='flex h-9 shrink-0 items-center gap-1 px-1.5'>
      <IconTooltip label={t`Back to the search`}>
        <button
          type='button'
          aria-label={t`Back to the search`}
          onClick={() => setPlaces(null)}
          className='icon-action size-6! shrink-0 focus-ring'
        >
          <ArrowLeftIcon />
        </button>
      </IconTooltip>
      <span title={title} className='min-w-0 truncate text-[13px]'>
        {title}
      </span>
      <span aria-live='polite' className='min-w-0 flex-1 truncate text-[12px] text-muted-foreground'>
        {t`${results} in ${files}`}
      </span>
      {count > 0 ? <OpenInOneEditor command='excerpts.search' onOpen={() => openPlaces(places)} /> : null}
      <IconTooltip label={t`Look again`}>
        <button
          type='button'
          aria-label={t`Look again`}
          onClick={() => void listAgain()}
          className='icon-action size-6! shrink-0 focus-ring'
        >
          <RefreshCwIcon />
        </button>
      </IconTooltip>
    </div>
  )
}
