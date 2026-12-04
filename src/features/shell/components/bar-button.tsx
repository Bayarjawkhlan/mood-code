import type { ComponentProps, ReactNode } from 'react'

import { Button } from '@/components/ui/button'
import { Kbd } from '@/components/ui/kbd'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { cn } from '@/lib/utils'

type BarButtonProps = Omit<ComponentProps<typeof Button>, 'children'> & {
  label: string
  shortcut?: string
  isActive?: boolean
  children: ReactNode
}

export const BarButton = ({ label, shortcut, isActive, disabled, className, children, ...props }: BarButtonProps) => (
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
      {shortcut ? <Kbd>{shortcut}</Kbd> : null}
    </TooltipContent>
  </Tooltip>
)
