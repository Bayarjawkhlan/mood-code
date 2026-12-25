import { ScrollView } from 'react-native'

import { MenuView } from '@expo/ui/community/menu'
import { useLingui } from '@lingui/react/macro'
import type { AccessLevel, ThreadSummary } from '@mood-code/protocol'
import * as Haptics from 'expo-haptics'

import { Icon } from '@/components/icon'
import { MenuLabel } from '@/components/menu-label'
import { ACCESS_LEVELS } from '@/features/settings/access-levels'
import { changeAccess, changeModel } from '@/features/threads/choice-actions'
import { EnvironmentMenu } from '@/features/threads/environment-menu'
import { ModelMenu } from '@/features/threads/model-menu'
import { useChoice, useChoiceOptions } from '@/stores/composer'
import { useTheme } from '@/theme/use-theme'

type AccessMenuProps = { threadId: string; access: AccessLevel; canChange: boolean; running: boolean }

function AccessMenu({ threadId, access, canChange, running }: AccessMenuProps) {
  const theme = useTheme()
  const { t } = useLingui()
  const level = ACCESS_LEVELS.find((candidate) => candidate.value === access)
  const color = access === 'full' ? theme.warning : theme.textSecondary
  const label = (
    <MenuLabel
      leading={<Icon name='shield' size={14} color={color} />}
      text={level ? t(level.label) : access}
      accessibilityLabel={t`Access level`}
      color={color}
      fixed={!canChange}
    />
  )
  if (!canChange) return label

  const choose = (event: string) => {
    const next = ACCESS_LEVELS.find((candidate) => candidate.value === event)
    if (!next || next.value === access) return
    void Haptics.selectionAsync()
    void changeAccess(threadId, next.value)
  }

  return (
    <MenuView
      title={running ? t`Applies from the next turn` : t`Access level`}
      actions={ACCESS_LEVELS.map((candidate) => ({
        id: candidate.value,
        title: t(candidate.label),
        state: candidate.value === access ? 'on' : 'off'
      }))}
      onPressAction={({ nativeEvent }) => choose(nativeEvent.event)}
      colorScheme={theme.scheme}
    >
      {label}
    </MenuView>
  )
}

export function ThreadControls({ thread, running }: { thread: ThreadSummary; running: boolean }) {
  const { t } = useLingui()
  const threadId = thread.id
  const choice = useChoice(threadId)
  const options = useChoiceOptions(threadId)
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      keyboardShouldPersistTaps='always'
      style={{ flexGrow: 0 }}
      contentContainerStyle={{ paddingHorizontal: 4 }}
    >
      {choice && options ? (
        <>
          <ModelMenu
            quiet
            title={running ? t`Applies from the next turn` : undefined}
            providers={options.providers}
            pick={{ providerId: choice.providerId, model: choice.model, effort: choice.effort }}
            onPick={(pick) => void changeModel(threadId, pick)}
          />
          <AccessMenu
            threadId={threadId}
            access={choice.access}
            canChange={options.canChangeAccess}
            running={running}
          />
        </>
      ) : null}
      <EnvironmentMenu thread={thread} running={running} />
    </ScrollView>
  )
}
