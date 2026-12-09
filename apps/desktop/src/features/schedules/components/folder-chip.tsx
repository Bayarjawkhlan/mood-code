import { useLingui } from '@lingui/react/macro'
import { cn } from '@/lib/utils'
import { FolderIcon } from 'lucide-react'

type FolderChipProps = { folder: string | null; className?: string }

export const FolderChip = ({ folder, className }: FolderChipProps) => {
  const { t } = useLingui()

  return (
    <span
      title={folder ?? undefined}
      className={cn(
        'inline-flex max-w-full min-w-0 items-center gap-1 rounded-md bg-muted/60 px-1.5 py-0.5 text-xs',
        folder === null ? 'text-muted-foreground' : 'font-mono',
        className
      )}
    >
      <FolderIcon aria-hidden className='size-3 shrink-0 text-muted-foreground' />
      <span className='truncate'>{folder ?? t`A new scratch folder each run`}</span>
    </span>
  )
}
