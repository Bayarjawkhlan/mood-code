import type { ReactNode } from 'react'
import { IconTooltip } from '@/features/shortcuts/components/icon-button'

type RowButtonProps = { label: string; disabled?: boolean; onClick: () => void; children: ReactNode }

export const RowButton = ({ label, disabled, onClick, children }: RowButtonProps) => (
  <IconTooltip label={label}>
    <span className='inline-flex'>
      <button
        type='button'
        aria-label={label}
        disabled={disabled}
        onClick={onClick}
        className='icon-action size-7 disabled:pointer-events-none disabled:opacity-40 [&>svg]:size-4'
      >
        {children}
      </button>
    </span>
  </IconTooltip>
)
