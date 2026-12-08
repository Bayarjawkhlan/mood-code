import { msg } from '@lingui/core/macro'
import { useLingui } from '@lingui/react/macro'

import { ServerTogglesPage } from '@/features/settings/server-settings'

const SECTIONS = [{ title: msg`Updates`, keys: ['autoCheckUpdates', 'resumeAfterLimit'] }] as const

export default function MaintenanceScreen() {
  const { t } = useLingui()
  return <ServerTogglesPage title={t`Maintenance`} sections={SECTIONS} />
}
