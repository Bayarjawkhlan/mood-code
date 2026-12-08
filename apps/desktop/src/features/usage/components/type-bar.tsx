import { useLingui } from '@lingui/react'
import { formattingLocale } from '@/lib/i18n'
import { formatShare } from '../format'

type Part = { id: string; label: string; color: string; value: number }

type TypeBarProps = { label: string; parts: Array<Part>; format: (value: number) => string }

export const TypeBar = ({ label, parts, format }: TypeBarProps) => {
  useLingui()

  const locale = formattingLocale()
  const whole = parts.reduce((sum, part) => sum + part.value, 0)

  return (
    <div className='flex flex-col gap-4'>
      <div role='img' aria-label={label} className='flex h-3 overflow-hidden rounded-full bg-muted'>
        {whole > 0
          ? parts.map((part) => (
              <div key={part.id} style={{ width: `${(part.value / whole) * 100}%`, backgroundColor: part.color }} />
            ))
          : null}
      </div>
      <dl className='grid grid-cols-[auto_minmax(0,1fr)_auto_auto] items-center gap-x-3 gap-y-2 text-[13px]'>
        {parts.map((part) => (
          <div key={part.id} className='contents'>
            <span aria-hidden className='size-2.5 rounded-[3px]' style={{ backgroundColor: part.color }} />
            <dt className='truncate text-muted-foreground'>{part.label}</dt>
            <dd className='text-right text-foreground tabular-nums'>{format(part.value)}</dd>
            <dd className='w-14 text-right text-muted-foreground tabular-nums'>
              {formatShare(part.value, whole, locale)}
            </dd>
          </div>
        ))}
      </dl>
    </div>
  )
}
