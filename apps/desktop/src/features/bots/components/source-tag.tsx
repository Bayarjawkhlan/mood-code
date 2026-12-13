import { cn } from '@/lib/utils'

export const SourceTag = ({ tag, className }: { tag: string; className?: string }) => (
  <span
    className={cn(
      'shrink-0 rounded-[2px] border border-line2 px-1 font-mono text-[10px] leading-4 text-muted-foreground',
      className
    )}
  >
    {tag}
  </span>
)
