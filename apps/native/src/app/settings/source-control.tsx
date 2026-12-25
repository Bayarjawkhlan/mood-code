import { useLingui } from '@lingui/react/macro'

import { ServerSettingsPage } from '@/features/settings/server-page'
import { SERVER_PAGES } from '@/features/settings/server-rows'

export default function SourceControlScreen() {
  const { t } = useLingui()
  return <ServerSettingsPage title={t`Source control`} sections={SERVER_PAGES.sourceControl} />
}
