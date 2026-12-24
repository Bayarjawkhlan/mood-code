import { Trans } from '@lingui/react/macro'
import { Button } from '@/components/ui/button'
import { ListPlusIcon } from 'lucide-react'
import { useJobDialogs } from '../dialogs'

export const AddFromButton = () => {
  const setOpen = useJobDialogs((state) => state.setAddingFromIssues)
  return (
    <Button size='xs' variant='outline' onClick={() => setOpen(true)} className='w-fit shrink-0'>
      <ListPlusIcon data-icon='inline-start' />
      <Trans>Add from…</Trans>
    </Button>
  )
}
