import { useLingui } from '@lingui/react/macro'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { MinusIcon, PlusIcon } from 'lucide-react'

type StepperProps = {
  label: string
  value: number
  min: number
  max: number
  step?: number
  unit?: string
  onChange: (value: number) => void
  className?: string
}

export const Stepper = ({ label, value, min, max, step = 1, unit, onChange, className }: StepperProps) => {
  const { t } = useLingui()

  return (
    <div role='group' aria-label={label} className={cn('flex items-center gap-2', className)}>
      <span className='min-w-0 flex-1 text-foreground'>{label}</span>
      <Button
        variant='outline'
        size='icon-xs'
        aria-label={t`Fewer`}
        disabled={value <= min}
        onClick={() => onChange(Math.max(min, value - step))}
      >
        <MinusIcon />
      </Button>
      <span aria-live='polite' className={cn('text-center font-mono text-[12px] tabular-nums', unit ? 'w-11' : 'w-5')}>
        {unit ? `${value} ${unit}` : value}
      </span>
      <Button
        variant='outline'
        size='icon-xs'
        aria-label={t`More`}
        disabled={value >= max}
        onClick={() => onChange(Math.min(max, value + step))}
      >
        <PlusIcon />
      </Button>
    </div>
  )
}
