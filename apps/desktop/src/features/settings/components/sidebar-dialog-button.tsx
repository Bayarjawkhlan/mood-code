import { Trans } from '@lingui/react/macro'
import { Button } from '@/components/ui/button'
import { useRail } from '@/features/sidebar/store'

type SidebarDialogButtonProps = {
  field: 'rowLayout' | 'hoverCardLines' | 'sidebarItems'
  id: string
  describedBy: string
}

export const SidebarDialogButton = ({ field, id, describedBy }: SidebarDialogButtonProps) => {
  const setRowsDialog = useRail((state) => state.setRowsDialog)
  const setCustomizing = useRail((state) => state.setCustomizing)

  const handleOpen = () => {
    if (field === 'sidebarItems') setCustomizing(true)
    else setRowsDialog(field === 'rowLayout' ? 'rows' : 'card')
  }

  return (
    <Button
      id={id}
      variant='secondary'
      size='sm'
      aria-labelledby={`${id}-label ${id}`}
      aria-describedby={describedBy}
      onClick={handleOpen}
    >
      <Trans>Customize…</Trans>
    </Button>
  )
}
