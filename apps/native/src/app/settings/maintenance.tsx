import { useLingui } from '@lingui/react/macro'

import { ServerSettingsPage } from '@/features/settings/server-page'
import { SERVER_PAGES } from '@/features/settings/server-rows'

export default function MaintenanceScreen() {
  const { t } = useLingui()
  return <ServerSettingsPage title={t`Maintenance`} sections={SERVER_PAGES.maintenance} />
}
