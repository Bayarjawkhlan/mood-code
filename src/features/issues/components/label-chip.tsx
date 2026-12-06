import type { IssueLabel } from '@/lib/ipc'

import { labelStyle } from '../utils'

export const LabelChip = ({ label }: { label: IssueLabel }) => (
  <span
    style={labelStyle(label.color)}
    className="inline-flex h-[18px] max-w-40 shrink-0 items-center truncate rounded-full px-1.5 text-[11px] leading-none font-medium"
  >
    {label.name}
  </span>
)
