import { msg } from '@lingui/core/macro'
import { useLingui } from '@lingui/react/macro'

import { ServerTogglesPage } from '@/features/settings/server-settings'

const SECTIONS = [{ title: msg`Commits`, keys: ['commitAskDefaultBranch', 'commitEditFirst'] }] as const

export default function SourceControlScreen() {
  const { t } = useLingui()
  return <ServerTogglesPage title={t`Source control`} sections={SECTIONS} />
}
