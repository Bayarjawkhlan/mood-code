import { IconTooltip } from '@/features/shortcuts/components/icon-button'

type RowActionProps = { label: string; onClick: () => void; children: React.ReactNode }

export const RowAction = ({ label, onClick, children }: RowActionProps) => (
  <IconTooltip label={label}>
    <button type='button' aria-label={label} onClick={onClick} className='icon-action'>
      {children}
    </button>
  </IconTooltip>
)
