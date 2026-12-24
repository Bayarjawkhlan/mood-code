import { Plural, Trans } from '@lingui/react/macro'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { isInside, relativeTo } from '@/features/files/paths'
import { useTranslate } from '@/lib/i18n'
import { LEFT_OUT_LABELS } from '../constants'
import { useSearch } from '../store'

export const LeftOut = ({ root }: { root: string }) => {
  const translate = useTranslate()
  const leftOut = useSearch((state) => state.leftOut)

  const count = leftOut.reduce((total, group) => total + group.count, 0)
  if (count === 0) return null
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type='button'
          className='shrink-0 rounded-sm underline decoration-dotted underline-offset-2 focus-ring hover:text-foreground'
        >
          <Plural value={count} one='# left out' other='# left out' />
        </button>
      </PopoverTrigger>
      <PopoverContent align='start' className='flex max-h-80 w-72 flex-col gap-2 overflow-y-auto p-3 text-[12px]'>
        <p className='text-muted-foreground'>
          <Trans>Files that were not searched. Files that Git ignores are not counted.</Trans>
        </p>
        {leftOut.map((group) => (
          <section key={group.reason}>
            <h3 className='font-medium'>
              {translate(LEFT_OUT_LABELS[group.reason])} ({group.count})
            </h3>
            <ul className='mt-0.5 text-muted-foreground'>
              {group.paths.map((path) => (
                <li key={path} className='break-all'>
                  {isInside(root, path) ? relativeTo(root, path) : path}
                </li>
              ))}
              {group.count > group.paths.length ? (
                <li>
                  <Plural value={group.count - group.paths.length} one='and # more' other='and # more' />
                </li>
              ) : null}
            </ul>
          </section>
        ))}
      </PopoverContent>
    </Popover>
  )
}
