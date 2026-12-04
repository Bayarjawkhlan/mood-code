import { cn } from '@/lib/utils'

export const AppMark = ({ className }: { className?: string }) => (
  <svg viewBox="0 0 16 16" aria-hidden className={cn('size-4 shrink-0', className)}>
    <rect x="0.5" y="0.5" width="15" height="15" rx="4" className="fill-secondary stroke-border" />
    <path
      d="M4 11V5.2L6.2 8.4 8.4 5.2V11"
      fill="none"
      strokeWidth="1.3"
      strokeLinecap="round"
      strokeLinejoin="round"
      className="stroke-foreground"
    />
    <circle cx="11.2" cy="9.6" r="1.4" fill="none" strokeWidth="1.1" className="stroke-(--code-function)" />
  </svg>
)
