import { useLingui } from '@lingui/react/macro'

import { ServerTogglesPage } from '@/features/settings/server-settings'
import { TOGGLE_PAGES } from '@/features/settings/toggles'

export default function AgentBehaviorScreen() {
  const { t } = useLingui()
  return <ServerTogglesPage title={t`Agent behavior`} sections={TOGGLE_PAGES.agentBehavior} />
}
