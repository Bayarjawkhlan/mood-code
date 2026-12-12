import { Trans } from '@lingui/react/macro'
import type { ReactNode } from 'react'
import { SearchIcon } from 'lucide-react'
import { useHub } from '../store'

type ListColumnProps = { placeholder: string; top?: ReactNode; footer?: ReactNode; children: ReactNode }

export const ListColumn = ({ placeholder, top, footer, children }: ListColumnProps) => {
  const query = useHub((state) => state.query)
  const setQuery = useHub((state) => state.setQuery)

  return (
    <div className='flex w-[312px] shrink-0 flex-col border-r border-line'>
      <div className='flex flex-col gap-2 border-b border-line p-3'>
        <label className='flex h-8 items-center gap-2 input-field px-2.5'>
          <SearchIcon className='size-3.5 shrink-0 text-muted-foreground' />
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={placeholder}
            aria-label={placeholder}
            spellCheck={false}
            className='min-w-0 flex-1 bg-transparent text-[13px] outline-none'
          />
        </label>
        {top}
      </div>
      <div className='min-h-0 flex-1 overflow-y-auto'>{children}</div>
      {footer ? <div className='flex shrink-0 items-center gap-2 border-t border-line p-3'>{footer}</div> : null}
    </div>
  )
}

export const NoFileOpen = () => (
  <div className='flex flex-1 items-center justify-center p-8 text-center text-[13px] text-muted-foreground'>
    <Trans>Pick a file to see and edit it here.</Trans>
  </div>
)
