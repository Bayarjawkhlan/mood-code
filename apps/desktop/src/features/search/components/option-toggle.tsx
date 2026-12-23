import { Toggle } from '@/components/ui/toggle'
import { IconTooltip } from '@/features/shortcuts/components/icon-button'
import { cn } from '@/lib/utils'
import type { LucideIcon } from 'lucide-react'

type OptionToggleProps = {
  label: string
  icon: LucideIcon
  isOn: boolean
  onChange: (isOn: boolean) => void
  className?: string
}

export const OptionToggle = ({ label, icon: Icon, isOn, onChange, className }: OptionToggleProps) => (
  <IconTooltip label={label}>
    <Toggle
      size='sm'
      aria-label={label}
      pressed={isOn}
      onPressedChange={onChange}
      // Keeps the focus in the field; WebKit would give it to nobody.
      onMouseDown={(event) => event.preventDefault()}
      className={cn(
        'size-5 min-w-5 rounded-[4px] p-0 text-muted-foreground data-[state=on]:bg-foreground/15 data-[state=on]:text-foreground [&_svg]:size-3.5!',
        className
      )}
    >
      <Icon />
    </Toggle>
  </IconTooltip>
)
