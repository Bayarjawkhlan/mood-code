import { msg } from '@lingui/core/macro'
import { useLingui } from '@lingui/react/macro'

import { ServerTogglesPage } from '@/features/settings/server-settings'

const SECTIONS = [
  { title: msg`Usage limits`, keys: ['snoozeUntilLimitReset'] },
  { title: msg`Auto-settle`, keys: ['autoSettle', 'autoSettleKeepUnread', 'settleScheduleRuns'] },
  { title: msg`Simulators`, keys: ['agentsUseSimulators'] }
] as const

export default function AgentBehaviorScreen() {
  const { t } = useLingui()
  return <ServerTogglesPage title={t`Agent behavior`} sections={SECTIONS} />
}
