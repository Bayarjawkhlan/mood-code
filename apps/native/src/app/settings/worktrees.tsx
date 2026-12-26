import { useLingui } from '@lingui/react/macro'

import { GlassCircle } from '@/components/glass'
import { Notice } from '@/features/settings/rows'
import { SettingsPage } from '@/features/settings/settings-page'
import { WorktreeList, useWorktreeList } from '@/features/worktrees/worktree-list'
import { useBusy } from '@/lib/use-busy'
import { EVERY_PROJECT } from '@/stores/worktrees'

export default function WorktreesScreen() {
  const { t } = useLingui()
  const { error, load, supported } = useWorktreeList(EVERY_PROJECT)
  const [busy, run] = useBusy()
  return (
    <SettingsPage
      title={t`Worktrees`}
      right={<GlassCircle icon='refresh' label={t`Refresh`} disabled={busy} onPress={() => run(load)} />}
    >
      {supported ? (
        <WorktreeList scope={EVERY_PROJECT} error={error} onRetry={() => void load()} />
      ) : (
        <Notice title={t`Update the desktop`} message={t`This Mood Code cannot show its worktrees on the phone yet.`} />
      )}
    </SettingsPage>
  )
}
