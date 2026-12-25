import { useLingui } from '@lingui/react/macro'

import { ServerTogglesPage } from '@/features/settings/server-settings'
import { TOGGLE_PAGES } from '@/features/settings/toggles'

export default function SourceControlScreen() {
  const { t } = useLingui()
  return <ServerTogglesPage title={t`Source control`} sections={TOGGLE_PAGES.sourceControl} />
}
