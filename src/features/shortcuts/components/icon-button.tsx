import type { ComponentProps, ReactElement, ReactNode } from 'react'

import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { cn } from '@/lib/utils'

import { useCommandKeys } from '../store'
import type { KeyBinding } from '../types'
import { ComboKeys } from './combo-keys'

type TooltipSide = ComponentProps<typeof TooltipContent>['side']

type IconTooltipProps = {
  label: string
  // A registered command id; the tooltip shows its current keys, so it follows a rebinding.
  command?: string
  // Keys handled outside the registry (⌘K in a shell, for example).
  combo?: KeyBinding
  side?: TooltipSide
  children: ReactElement
}

export const IconTooltip = ({ label, command, combo, side = 'bottom', children }: IconTooltipProps) => {
  const commandKeys = useCommandKeys(command)

  const keys = command ? commandKeys : (combo ?? null)
  return (
    <Tooltip>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipContent side={side} className="flex items-center gap-2">
        {label}
        {keys ? <ComboKeys combo={keys} /> : null}
      </TooltipContent>
    </Tooltip>
  )
}

type IconButtonProps = Omit<ComponentProps<typeof Button>, 'children'> & {
  label: string
  command?: string
  combo?: KeyBinding
  side?: TooltipSide
  isActive?: boolean
  children: ReactNode
}

export const IconButton = ({
  label,
  command,
  combo,
  side,
  isActive,
  variant = 'ghost',
  size = 'icon-sm',
  className,
  children,
  ...props
}: IconButtonProps) => (
  <IconTooltip label={label} command={command} combo={combo} side={side}>
    {/* A disabled button fires no pointer events, so the wrapper keeps the tooltip working. */}
    <span className="inline-flex">
      <Button
        variant={variant}
        size={size}
        aria-label={label}
        aria-pressed={isActive}
        className={cn(
          variant === 'ghost' && 'text-muted-foreground hover:text-foreground',
          isActive && 'text-foreground',
          className
        )}
        {...props}
      >
        {children}
      </Button>
    </span>
  </IconTooltip>
)
