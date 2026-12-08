import type { MessageDescriptor } from '@lingui/core'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { useTranslate } from '@/lib/i18n'

type SegmentedProps<T extends string> = {
  label: string
  value: T
  options: ReadonlyArray<{ id: T; label: MessageDescriptor }>
  onChange: (value: T) => void
}

export const Segmented = <T extends string>({ label, value, options, onChange }: SegmentedProps<T>) => {
  const translate = useTranslate()

  return (
    <ToggleGroup
      type='single'
      size='sm'
      spacing={0}
      value={value}
      onValueChange={(next) => {
        const option = options.find((candidate) => candidate.id === next)
        if (option) onChange(option.id)
      }}
      aria-label={label}
      className='rounded-md bg-muted/50 p-0.5'
    >
      {options.map((option) => (
        <ToggleGroupItem
          key={option.id}
          value={option.id}
          className='h-7 rounded-[5px]! px-3 text-xs text-muted-foreground data-[state=on]:bg-foreground/12 data-[state=on]:text-foreground'
        >
          {translate(option.label)}
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  )
}
