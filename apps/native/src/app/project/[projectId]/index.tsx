import { useState } from 'react'

import { Alert, RefreshControl, ScrollView, View } from 'react-native'

import { plural } from '@lingui/core/macro'
import { useLingui } from '@lingui/react/macro'
import {
  type AccessLevel,
  CAPABILITY_FILES,
  CAPABILITY_NEW_THREAD,
  CAPABILITY_PROJECTS,
  CAPABILITY_SEARCH,
  CAPABILITY_WORKTREES
} from '@mood-code/protocol'
import { router, useLocalSearchParams } from 'expo-router'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { Button } from '@/components/button'
import { GroupCard, GroupRow, SectionHeader } from '@/components/grouped'
import { ProjectIcon } from '@/components/project-icon'
import { ScreenHeader, useHeaderInset } from '@/components/screen-header'
import { StateView } from '@/components/state-view'
import { Txt } from '@/components/text'
import { accessLabel } from '@/features/bots/labels'
import { Banner } from '@/features/bots/parts'
import { MenuValue, Setting, SwitchValue } from '@/features/jobs/form-parts'
import { setHidden } from '@/features/projects/actions'
import { LookPicker } from '@/features/projects/look-picker'
import { useProjectDetail } from '@/features/projects/use-project'
import { isHidden } from '@/features/projects/utils'
import { confirmFullAccess } from '@/features/security/confirm-full-access'
import { ACCESS_LEVELS } from '@/features/settings/access-levels'
import { useModelOptions } from '@/features/settings/server-settings'
import { ModelMenu } from '@/features/threads/model-menu'
import { heldAct } from '@/lib/ask-first'
import { useCapability, useConnection } from '@/stores/connection'
import { useTheme } from '@/theme/use-theme'

export default function ProjectScreen() {
  const theme = useTheme()
  const { t } = useLingui()
  const insets = useSafeAreaInsets()
  const headerInset = useHeaderInset()
  const { projectId } = useLocalSearchParams<{ projectId: string }>()
  const connected = useConnection((state) => state.status.kind === 'connected')
  const canChange = useCapability(CAPABILITY_PROJECTS)
  const canFiles = useCapability(CAPABILITY_FILES)
  const canSearch = useCapability(CAPABILITY_SEARCH)
  const canWorktrees = useCapability(CAPABILITY_WORKTREES)
  const canStart = useCapability(CAPABILITY_NEW_THREAD)
  const { project, detail, error, load, change } = useProjectDetail(projectId)
  const providers = useModelOptions() ?? []
  const [refreshing, setRefreshing] = useState(false)

  if (!project)
    return (
      <View style={{ flex: 1, backgroundColor: theme.background }}>
        <StateView title={t`This project is gone`} message={t`It was taken off the list. Its folder is still there.`} />
        <ScreenHeader title={t`Project`} />
      </View>
    )

  const refresh = async () => {
    setRefreshing(true)
    await load()
    setRefreshing(false)
  }
  const { name, path, environmentName } = project
  const isLocal = environmentName === undefined
  const hidden = isHidden(project)
  const params = { projectId }

  const chooseAccess = async (id: string) => {
    const access = ACCESS_LEVELS.find((level) => level.value === id)?.value
    if (!access || access === detail?.access) return
    const isAllowed =
      access !== 'full' ||
      (await confirmFullAccess(
        t`Give new threads in ${name} full access?`,
        t`Agents in new threads will run commands and change files without asking. Use it only in projects you trust.`
      ))
    if (isAllowed) await change({ type: 'access', access: access satisfies AccessLevel }, { access })
  }
  const chooseIcon = (icon: string | null) => {
    const save = () => void change({ type: 'icon', icon }, { project: { ...project, icon: icon ?? undefined } })
    if (project.pictureId === undefined) {
      save()
      return
    }
    Alert.alert(t`Replace its picture?`, t`A picture can only be chosen on the computer again.`, [
      { text: t`Cancel`, style: 'cancel' },
      { text: t`Replace`, onPress: heldAct(save) }
    ])
  }
  const openName = (field: 'name' | 'shortName') =>
    router.push({
      pathname: '/project/[projectId]/name',
      params: { projectId, field, ...(detail?.shortName && { ownShortName: detail.shortName }) }
    })

  return (
    <View style={{ flex: 1, backgroundColor: theme.background }}>
      <ScrollView
        contentContainerStyle={{ paddingTop: headerInset + 20, paddingBottom: insets.bottom + 32 }}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => void refresh()}
            progressViewOffset={headerInset}
            tintColor={theme.textSecondary}
          />
        }
      >
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14, paddingHorizontal: 20 }}>
          <ProjectIcon project={project} size={44} />
          <View style={{ flex: 1, gap: 2 }}>
            <Txt variant='stateTitle' weight='semibold' numberOfLines={2}>
              {name}
            </Txt>
            <Txt variant='caption' tone='secondary' selectable>
              {path}
            </Txt>
            {detail && detail.threads > 0 ? (
              <Txt variant='caption' tone='secondary'>
                {plural(detail.threads, { one: '# thread', other: '# threads' })}
              </Txt>
            ) : null}
          </View>
        </View>
        {canStart ? (
          <View style={{ paddingHorizontal: 17, paddingTop: 18 }}>
            <Button
              label={t`New thread`}
              kind='primary'
              fill
              disabled={!connected}
              onPress={() => router.push({ pathname: '/new-thread', params })}
            />
          </View>
        ) : null}

        {canFiles || canSearch || canWorktrees ? (
          <GroupCard style={{ marginTop: 18 }}>
            {canFiles ? (
              <GroupRow
                icon='folder'
                label={t`Files`}
                chevron
                separator={canSearch || canWorktrees}
                onPress={() => router.push({ pathname: '/project/[projectId]/files', params })}
              />
            ) : null}
            {canSearch ? (
              <GroupRow
                icon='search'
                label={t`Search in files`}
                chevron
                separator={canWorktrees && isLocal}
                onPress={() => router.push({ pathname: '/project/[projectId]/search', params })}
              />
            ) : null}
            {canWorktrees && isLocal ? (
              <GroupRow
                icon='worktree'
                label={t`Worktrees`}
                chevron
                onPress={() => router.push({ pathname: '/project/[projectId]/worktrees', params })}
              />
            ) : null}
          </GroupCard>
        ) : null}

        {canChange ? (
          <>
            <SectionHeader title={t`In the list`} />
            <GroupCard>
              {isLocal ? (
                <Setting
                  label={t`Pinned`}
                  hint={t`It stands above the others.`}
                  wrap={false}
                  separator
                  trailing={
                    <SwitchValue
                      label={t`Pinned`}
                      value={project.pinned}
                      disabled={!connected}
                      onValueChange={(pinned) =>
                        void change({ type: 'pinned', pinned }, { project: { ...project, pinned } })
                      }
                    />
                  }
                />
              ) : null}
              <Setting
                label={t`Hidden`}
                hint={t`Its threads stay. Find it again under Hidden projects.`}
                wrap={false}
                trailing={
                  <SwitchValue
                    label={t`Hidden`}
                    value={hidden}
                    disabled={!connected}
                    onValueChange={(next) => void setHidden(project, next)}
                  />
                }
              />
            </GroupCard>
          </>
        ) : null}

        {!isLocal ? (
          <View style={{ paddingHorizontal: 17, paddingTop: 20 }}>
            <Banner icon='info'>
              {t`This project is on ${environmentName}. Its name, look and defaults are changed in Mood Code there.`}
            </Banner>
          </View>
        ) : null}
        {error !== null && !detail ? (
          <View style={{ paddingHorizontal: 17, paddingTop: 20 }}>
            <Banner icon='warning'>{error}</Banner>
          </View>
        ) : null}

        {isLocal && detail ? (
          <>
            <SectionHeader title={t`Name and look`} />
            <GroupCard>
              <GroupRow icon='pencil' label={t`Name`} value={name} chevron separator onPress={() => openName('name')} />
              <GroupRow
                icon='textSize'
                label={t`Short name`}
                value={detail.shortName ?? t`From the name (${project.shortName})`}
                chevron
                separator
                onPress={() => openName('shortName')}
              />
              <LookPicker
                project={project}
                onColor={(color) => void change({ type: 'color', color }, { project: { ...project, color } })}
                onIcon={chooseIcon}
              />
            </GroupCard>

            <SectionHeader title={t`New threads start with`} />
            <GroupCard>
              <Setting
                label={t`Agent`}
                separator
                trailing={
                  <ModelMenu
                    title={t`Agent and model`}
                    quiet
                    providers={providers}
                    pick={detail.model}
                    usual={{
                      label: t`Your last pick`,
                      onPick: () => void change({ type: 'followLast' }, { model: null })
                    }}
                    onPick={(model) => void change({ type: 'model', model }, { model })}
                  />
                }
              />
              <Setting
                label={t`Access`}
                separator
                hint={
                  detail.model === null
                    ? undefined
                    : t`Choosing “Your last pick” as the agent brings back the usual access too.`
                }
                trailing={
                  <MenuValue
                    label={t`Access`}
                    value={accessLabel(t, detail.access)}
                    options={ACCESS_LEVELS.map((level) => ({
                      id: level.value,
                      label: t(level.label),
                      hint: t(level.description)
                    }))}
                    selected={detail.access}
                    onChoose={(id) => void chooseAccess(id)}
                  />
                }
              />
              <Setting
                label={t`In a new worktree`}
                hint={t`Each thread gets its own copy of the project and its own branch.`}
                wrap={false}
                trailing={
                  <SwitchValue
                    label={t`In a new worktree`}
                    value={detail.worktreeDefault}
                    disabled={!connected}
                    onValueChange={(on) => void change({ type: 'worktreeDefault', on }, { worktreeDefault: on })}
                  />
                }
              />
            </GroupCard>

            <GroupCard style={{ marginTop: 28 }}>
              <GroupRow
                icon='minusCircle'
                label={t`Remove from the list`}
                destructive
                onPress={() => router.push({ pathname: '/project/[projectId]/remove', params })}
              />
            </GroupCard>
            <Txt variant='caption' tone='secondary' style={{ paddingHorizontal: 23, paddingTop: 8 }}>
              {t`Nothing on the disk is touched.`}
            </Txt>
          </>
        ) : null}
      </ScrollView>
      <ScreenHeader title={name} subtitle={environmentName ?? t`Project`} />
    </View>
  )
}
