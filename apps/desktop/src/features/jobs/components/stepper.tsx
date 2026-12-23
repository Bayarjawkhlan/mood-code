import { useLingui } from '@lingui/react/macro'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { MinusIcon, PlusIcon } from 'lucide-react'

type StepperProps = {
  label: string
  value: number
  min: number
  max: number
  onChange: (value: number) => void
  className?: string
}

export const Stepper = ({ label, value, min, max, onChange, className }: StepperProps) => {
  const { t } = useLingui()

  return (
    <div role='group' aria-label={label} className={cn('flex items-center gap-2', className)}>
      <span className='min-w-0 flex-1 text-foreground'>{label}</span>
      <Button
        variant='outline'
        size='icon-xs'
        aria-label={t`Fewer`}
        disabled={value <= min}
        onClick={() => onChange(value - 1)}
      >
        <MinusIcon />
      </Button>
      <span aria-live='polite' className='w-5 text-center font-mono text-[12px] tabular-nums'>
        {value}
      </span>
      <Button
        variant='outline'
        size='icon-xs'
        aria-label={t`More`}
        disabled={value >= max}
        onClick={() => onChange(value + 1)}
      >
        <PlusIcon />
      </Button>
    </div>
  )
}
