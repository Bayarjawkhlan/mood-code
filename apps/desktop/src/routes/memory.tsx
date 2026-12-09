import { Trans, useLingui } from '@lingui/react/macro'
import { createFileRoute } from '@tanstack/react-router'
import { Button } from '@/components/ui/button'
import { useSettingsDialog } from '@/features/settings/store'
import { ComingSoonPage } from '@/features/shell/components/coming-soon-page'
import { BrainIcon } from 'lucide-react'

export const Route = createFileRoute('/memory')({ component: Page })

function Page() {
  const { t } = useLingui()

  return (
    <ComingSoonPage
      title={t`Memory`}
      icon={BrainIcon}
      description={t`Read and edit the memory vault’s notes here. Until then, they are in Settings → Memory.`}
    >
      <Button variant='secondary' size='sm' onClick={() => useSettingsDialog.getState().open('memory')}>
        <Trans>Open Settings → Memory</Trans>
      </Button>
    </ComingSoonPage>
  )
}
