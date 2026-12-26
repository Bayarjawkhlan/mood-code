import { useState } from 'react'

import { RefreshControl, ScrollView, View } from 'react-native'

import { useLingui } from '@lingui/react/macro'
import { useLocalSearchParams } from 'expo-router'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { ScreenHeader, useHeaderInset } from '@/components/screen-header'
import { WorktreeList, useWorktreeList } from '@/features/worktrees/worktree-list'
import { useProject } from '@/stores/threads'
import { useTheme } from '@/theme/use-theme'

export default function ProjectWorktreesScreen() {
  const theme = useTheme()
  const { t } = useLingui()
  const insets = useSafeAreaInsets()
  const headerInset = useHeaderInset()
  const { projectId } = useLocalSearchParams<{ projectId: string }>()
  const project = useProject(projectId)
  const { error, load } = useWorktreeList(projectId)
  const [refreshing, setRefreshing] = useState(false)
  const refresh = async () => {
    setRefreshing(true)
    await load()
    setRefreshing(false)
  }
  return (
    <View style={{ flex: 1, backgroundColor: theme.background }}>
      <ScrollView
        contentContainerStyle={{ paddingTop: headerInset, paddingBottom: insets.bottom + 32 }}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => void refresh()}
            progressViewOffset={headerInset}
            tintColor={theme.textSecondary}
          />
        }
      >
        <WorktreeList scope={projectId} error={error} onRetry={() => void load()} />
      </ScrollView>
      <ScreenHeader title={t`Worktrees`} subtitle={project?.name} />
    </View>
  )
}
