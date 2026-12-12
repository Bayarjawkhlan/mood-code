import { ToggleGroup as ToggleGroupPrimitive } from 'radix-ui'
import { useTranslate } from '@/lib/i18n'
import type { Label } from '@/lib/i18n'
import { cn } from '@/lib/utils'

type SegmentedProps<T extends string> = {
  value: T
  options: ReadonlyArray<{ id: T; label: Label; disabled?: boolean }>
  onChange: (value: T) => void
  labelledBy?: string
  label?: string
  describedBy?: string
  className?: string
}

export const Segmented = <T extends string>({
  value,
  options,
  onChange,
  labelledBy,
  label,
  describedBy,
  className
}: SegmentedProps<T>) => {
  const translate = useTranslate()

  // Radix sends an empty value when the pressed item is pressed again; a segmented control always keeps one.
  const handleChange = (next: string) => {
    const option = options.find((candidate) => candidate.id === next)
    if (option) onChange(option.id)
  }

  return (
    <ToggleGroupPrimitive.Root
      type='single'
      value={value}
      onValueChange={handleChange}
      aria-labelledby={labelledBy}
      aria-label={label}
      aria-describedby={describedBy}
      className={cn('flex h-7 shrink-0 items-stretch overflow-hidden rounded-sm border border-line', className)}
    >
      {options.map((option) => (
        <ToggleGroupPrimitive.Item
          key={option.id}
          value={option.id}
          disabled={option.disabled}
          className='border-l border-line px-2.5 text-[13px] whitespace-nowrap text-fg2 outline-none first:border-l-0 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset disabled:pointer-events-none disabled:opacity-50 data-[state=on]:bg-raise data-[state=on]:text-foreground'
        >
          {translate(option.label)}
        </ToggleGroupPrimitive.Item>
      ))}
    </ToggleGroupPrimitive.Root>
  )
}
