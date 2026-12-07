import { useLingui } from '@lingui/react/macro'
import { CheckIcon } from 'lucide-react'

import { INSTANCE_COLORS } from '@/features/models/constants'
import { cn } from '@/lib/utils'

type ColorSwatchesProps = { value: string | null; label: string; onChange: (color: string | null) => void }

export const ColorSwatches = ({ value, label, onChange }: ColorSwatchesProps) => {
  const { t } = useLingui()

  return (
    <div role="radiogroup" aria-label={label} className="flex items-center gap-1.5">
      <button
        type="button"
        role="radio"
        aria-checked={value === null}
        aria-label={t`No colour`}
        onClick={() => onChange(null)}
        className={cn(
          'flex size-5 items-center justify-center rounded-full border border-dashed border-muted-foreground/60 focus-ring',
          value === null && 'ring-2 ring-foreground/70 ring-offset-1 ring-offset-background'
        )}
      />
      {INSTANCE_COLORS.map((color) => (
        <button
          key={color}
          type="button"
          role="radio"
          aria-checked={value === color}
          aria-label={color}
          onClick={() => onChange(color)}
          style={{ backgroundColor: color }}
          className={cn(
            'flex size-5 items-center justify-center rounded-full focus-ring',
            value === color && 'ring-2 ring-foreground/70 ring-offset-1 ring-offset-background'
          )}
        >
          {value === color ? <CheckIcon className="size-3 text-background" /> : null}
        </button>
      ))}
    </div>
  )
}
