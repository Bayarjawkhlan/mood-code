import type { IssueLabel } from '@/lib/ipc'
import { labelStyle } from '../utils'

export const LabelChip = ({ label }: { label: IssueLabel }) => (
  <span className='inline-flex h-[18px] max-w-40 shrink-0 items-center gap-1.5 rounded-sm border border-line px-1.5 text-[11px] leading-none text-fg2'>
    <span
      aria-hidden
      style={{ backgroundColor: labelStyle(label.color).backgroundColor }}
      className='size-1.5 shrink-0 rounded-full'
    />
    <span className='truncate'>{label.name}</span>
  </span>
)
