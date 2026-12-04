import type { ComponentProps, ReactNode } from 'react'

import { Button } from '@/components/ui/button'
import { Kbd } from '@/components/ui/kbd'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { ComboKeys } from '@/features/shortcuts/components/combo-keys'
import { useCommandKeys } from '@/features/shortcuts/store'
import { cn } from '@/lib/utils'

type BarButtonProps = Omit<ComponentProps<typeof Button>, 'children'> & {
  label: string
  shortcut?: string
  // A registered command id; its current keys replace `shortcut`, so the hint follows a rebinding.
  command?: string
  isActive?: boolean
  children: ReactNode
}

export const BarButton = ({
  label,
  shortcut,
  command,
  isActive,
  disabled,
  className,
  children,
  ...props
}: BarButtonProps) => {
  const commandKeys = useCommandKeys(command)

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        {/* A disabled button fires no pointer events, so the wrapper keeps the tooltip working. */}
        <span className="inline-flex">
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={label}
            aria-pressed={isActive}
            disabled={disabled}
            className={cn(
              'size-7 text-muted-foreground hover:text-foreground [&_svg:not([class*=size-])]:size-4',
              isActive && 'text-foreground',
              className
            )}
            {...props}
          >
            {children}
          </Button>
        </span>
      </TooltipTrigger>
      <TooltipContent side="bottom" className="flex items-center gap-2">
        {label}
        {commandKeys ? <ComboKeys combo={commandKeys} /> : shortcut && !command ? <Kbd>{shortcut}</Kbd> : null}
      </TooltipContent>
    </Tooltip>
  )
}
