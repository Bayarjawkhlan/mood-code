import type { SymbolKind } from '@/lib/ipc'
import { cn } from '@/lib/utils'
import {
  BoxIcon,
  BracesIcon,
  ComponentIcon,
  HashIcon,
  ListIcon,
  PaletteIcon,
  PuzzleIcon,
  ShapesIcon,
  SquareFunctionIcon,
  TypeIcon,
  VariableIcon
} from 'lucide-react'
import type { LucideIcon } from 'lucide-react'

const ICONS: Record<SymbolKind, { icon: LucideIcon; tone: string }> = {
  class: { icon: ComponentIcon, tone: 'text-(--code-type)' },
  interface: { icon: ShapesIcon, tone: 'text-(--code-type)' },
  enum: { icon: ListIcon, tone: 'text-(--code-type)' },
  type: { icon: TypeIcon, tone: 'text-(--code-type)' },
  module: { icon: BracesIcon, tone: 'text-(--code-keyword)' },
  function: { icon: SquareFunctionIcon, tone: 'text-(--code-function)' },
  method: { icon: BoxIcon, tone: 'text-(--code-function)' },
  variable: { icon: VariableIcon, tone: 'text-(--code-variable)' },
  implementation: { icon: PuzzleIcon, tone: 'text-(--code-keyword)' },
  selector: { icon: PaletteIcon, tone: 'text-(--code-variable)' },
  heading: { icon: HashIcon, tone: 'text-muted-foreground' }
}

export const SymbolIcon = ({ kind, className }: { kind: SymbolKind; className?: string }) => {
  const { icon: Icon, tone } = ICONS[kind]
  return <Icon aria-hidden className={cn('size-3.5 shrink-0', tone, className)} />
}
