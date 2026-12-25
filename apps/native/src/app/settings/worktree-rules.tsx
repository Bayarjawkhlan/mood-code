import { useLingui } from '@lingui/react/macro'

import { ServerSettingsPage } from '@/features/settings/server-page'
import { SERVER_PAGES } from '@/features/settings/server-rows'

export default function WorktreeRulesScreen() {
  const { t } = useLingui()
  return <ServerSettingsPage title={t`Worktree rules`} sections={SERVER_PAGES.worktreeRules} />
}
