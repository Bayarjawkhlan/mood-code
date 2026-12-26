import { useLingui } from '@lingui/react/macro'

import { ServerSettingsPage } from '@/features/settings/server-page'
import { SERVER_PAGES } from '@/features/settings/server-rows'

export default function SubThreadsScreen() {
  const { t } = useLingui()
  return <ServerSettingsPage title={t`Sub-threads`} sections={SERVER_PAGES.subThreads} />
}
