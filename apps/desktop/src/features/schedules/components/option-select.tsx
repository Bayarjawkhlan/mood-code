import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { cn } from '@/lib/utils'

type OptionSelectProps<T extends string> = {
  id?: string
  label: string
  value: T
  options: ReadonlyArray<{ value: T; label: string; disabled?: boolean }>
  onChange: (value: T) => void
  className?: string
}

export const OptionSelect = <T extends string>({
  id,
  label,
  value,
  options,
  onChange,
  className
}: OptionSelectProps<T>) => {
  const handleChange = (next: string) => {
    const option = options.find((candidate) => candidate.value === next)
    if (option) onChange(option.value)
  }

  return (
    <Select value={value} onValueChange={handleChange}>
      <SelectTrigger id={id} aria-label={label} className={cn('min-w-0 text-[13px]', className)}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent position='popper' align='start'>
        <SelectGroup>
          {options.map((option) => (
            <SelectItem key={option.value} value={option.value} disabled={option.disabled} className='text-[13px]'>
              {option.label}
            </SelectItem>
          ))}
        </SelectGroup>
      </SelectContent>
    </Select>
  )
}
