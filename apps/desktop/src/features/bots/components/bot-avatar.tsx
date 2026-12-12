import { cn } from '@/lib/utils'
import { BotIcon } from 'lucide-react'

const SIZES = {
  sm: 'size-4 [&_svg]:size-3',
  md: 'size-7 [&_svg]:size-4',
  lg: 'size-11 [&_svg]:size-6'
} as const

export const BotAvatar = ({ size = 'sm', className }: { size?: keyof typeof SIZES; className?: string }) => (
  <span
    aria-hidden
    className={cn(
      'flex shrink-0 items-center justify-center rounded-[3px] bg-foreground text-background',
      SIZES[size],
      className
    )}
  >
    <BotIcon />
  </span>
)
