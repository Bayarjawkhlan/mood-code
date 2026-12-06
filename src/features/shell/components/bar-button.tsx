import type { ComponentProps } from 'react'

import { IconButton } from '@/features/shortcuts/components/icon-button'
import { cn } from '@/lib/utils'

export const BarButton = ({ className, ...props }: ComponentProps<typeof IconButton>) => (
  <IconButton className={cn('size-7 [&_svg:not([class*=size-])]:size-4', className)} {...props} />
)
