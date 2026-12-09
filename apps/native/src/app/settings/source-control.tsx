import { msg } from '@lingui/core/macro'
import { useLingui } from '@lingui/react/macro'

import { ServerTogglesPage } from '@/features/settings/server-settings'

const SECTIONS = [
  { title: msg`Commits`, keys: ['commitAskDefaultBranch', 'commitEditFirst'] },
  {
    title: msg`Worktrees`,
    keys: ['worktreeFromRemote', 'worktreeDeleteWithThread', 'worktreeDeleteMerged', 'worktreeDeleteInactive']
  },
  {
    title: msg`Pull requests`,
    keys: ['prDraft', 'prUseTemplate', 'prFillWithAgent', 'prOpenInBrowser', 'keepMainUpToDate']
  }
] as const

export default function SourceControlScreen() {
  const { t } = useLingui()
  return <ServerTogglesPage title={t`Source control`} sections={SECTIONS} />
}
