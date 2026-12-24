import { Trans, useLingui } from '@lingui/react/macro'
import { useNavigate } from '@tanstack/react-router'
import { Button } from '@/components/ui/button'
import { SettingsRowFrame } from '@/features/settings/components/settings-card'
import { openSetup } from '../open'

const ID = 'open-setup'

export const OpenSetupRow = () => {
  const navigate = useNavigate()
  const { t } = useLingui()

  return (
    <SettingsRowFrame
      id={ID}
      title={t`Setup`}
      description={t`The four screens of a new install: look, agents, first project and extras. Opening them changes nothing.`}
    >
      <Button
        id={ID}
        aria-describedby={`${ID}-description`}
        variant='outline'
        size='sm'
        className='text-[13px]'
        onClick={() => openSetup(navigate)}
      >
        <Trans>Open setup</Trans>
      </Button>
    </SettingsRowFrame>
  )
}
