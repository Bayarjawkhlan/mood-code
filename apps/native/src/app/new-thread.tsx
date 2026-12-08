import { useMemo, useState } from 'react'

import { FlatList, KeyboardAvoidingView, Pressable, View } from 'react-native'

import { Plural, Trans, useLingui } from '@lingui/react/macro'
import type { ProjectView } from '@mood-code/protocol'
import { router } from 'expo-router'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { GlassCircle } from '@/components/glass'
import { Icon } from '@/components/icon'
import { ProjectIcon } from '@/components/project-icon'
import { SearchField } from '@/components/search-field'
import { SheetHeader } from '@/components/sheet-header'
import { Txt } from '@/components/text'
import { request } from '@/connection/session'
import { Composer } from '@/features/chat/composer'
import { environmentNames } from '@/features/threads/utils'
import { useKeyboardVisible } from '@/lib/use-keyboard-visible'
import { useConnection } from '@/stores/connection'
import { useThreads } from '@/stores/threads'
import { useTheme } from '@/theme/use-theme'

function shortenPath(path: string) {
  return path.replace(/^\/Users\/[^/]+/, '~').replace(/^\/home\/[^/]+/, '~')
}

function ProjectRow({
  project,
  first,
  last,
  onPress
}: {
  project: ProjectView
  first: boolean
  last: boolean
  onPress: () => void
}) {
  const theme = useTheme()
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole='button'
      style={({ pressed }) => ({
        backgroundColor: pressed ? theme.selected : theme.surfaceGroup,
        marginHorizontal: 17,
        borderTopLeftRadius: first ? 22 : 0,
        borderTopRightRadius: first ? 22 : 0,
        borderBottomLeftRadius: last ? 22 : 0,
        borderBottomRightRadius: last ? 22 : 0,
        borderCurve: 'continuous'
      })}
    >
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          minHeight: 62,
          paddingLeft: 17,
          paddingRight: 16,
          gap: 14
        }}
      >
        <ProjectIcon project={project} size={16} />
        <View style={{ flex: 1, paddingVertical: 10, gap: 1 }}>
          <Txt weight='bold' numberOfLines={2}>
            {project.name}
          </Txt>
          <Txt variant='meta' tone='secondary' numberOfLines={1} ellipsizeMode='middle'>
            {shortenPath(project.path)}
          </Txt>
        </View>
        <Icon name='chevronRight' size={13} color={theme.chevron} weight='semibold' />
      </View>
      {last ? null : <View style={{ height: 0.5, backgroundColor: theme.separator, marginLeft: 47 }} />}
    </Pressable>
  )
}

function EnvironmentRow({
  name,
  count,
  first,
  last,
  onPress
}: {
  name: string
  count: number
  first: boolean
  last: boolean
  onPress: () => void
}) {
  const theme = useTheme()
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole='button'
      style={({ pressed }) => ({
        backgroundColor: pressed ? theme.selected : theme.surfaceGroup,
        marginHorizontal: 17,
        borderTopLeftRadius: first ? 22 : 0,
        borderTopRightRadius: first ? 22 : 0,
        borderBottomLeftRadius: last ? 22 : 0,
        borderBottomRightRadius: last ? 22 : 0,
        borderCurve: 'continuous'
      })}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', minHeight: 62, paddingLeft: 17, paddingRight: 16 }}>
        <View style={{ flex: 1, paddingVertical: 10, gap: 1 }}>
          <Txt weight='bold' numberOfLines={1}>
            {name}
          </Txt>
          <Txt variant='meta' tone='secondary'>
            <Plural value={count} one='# project' other='# projects' />
          </Txt>
        </View>
        <Icon name='chevronRight' size={13} color={theme.chevron} weight='semibold' />
      </View>
      {last ? null : <View style={{ height: 0.5, backgroundColor: theme.separator, marginLeft: 17 }} />}
    </Pressable>
  )
}

export default function NewThreadSheet() {
  const insets = useSafeAreaInsets()
  const { t } = useLingui()
  const projects = useThreads((state) => state.projects)
  const connected = useConnection((state) => state.status.kind === 'connected')
  const [query, setQuery] = useState('')
  const [project, setProject] = useState<ProjectView | null>(null)
  // undefined: not chosen yet; null: the desktop itself; a name: an environment it relays to.
  const [environment, setEnvironment] = useState<string | null | undefined>(undefined)
  const machineName = useConnection((state) => state.hello?.machineName ?? '')
  const keyboard = useKeyboardVisible()

  const environments = useMemo(() => environmentNames(projects), [projects])
  const asksEnvironment = environments.length > 1
  const environmentLabel = (name: string | null) => name ?? machineName

  const visible = useMemo(() => {
    const needle = query.trim().toLowerCase()
    return projects
      .filter((item) => !item.archived)
      .filter((item) => !asksEnvironment || (item.environmentName ?? null) === environment)
      .filter((item) => !needle || item.name.toLowerCase().includes(needle) || item.path.toLowerCase().includes(needle))
      .sort((a, b) => Number(b.pinned) - Number(a.pinned) || a.name.localeCompare(b.name))
  }, [projects, query, asksEnvironment, environment])

  if (project) {
    // The composer sits under the project, not at the sheet bottom: KeyboardAvoidingView mismeasures inside a form sheet.
    return (
      <View style={{ flex: 1 }}>
        <SheetHeader
          title={t`New thread`}
          left={<GlassCircle icon='chevronLeft' label={t`Choose another project`} onPress={() => setProject(null)} />}
        />
        <View style={{ paddingHorizontal: 17, gap: 14 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 6 }}>
            <ProjectIcon project={project} size={18} />
            <View style={{ flex: 1 }}>
              <Txt weight='semibold'>{project.name}</Txt>
              <Txt variant='caption' tone='secondary' numberOfLines={1} ellipsizeMode='middle'>
                {shortenPath(project.path)}
              </Txt>
            </View>
          </View>
          <Composer
            placeholder={t`What should the agent do?`}
            running={false}
            queued={0}
            disabled={!connected}
            autoFocus
            onSend={async (text) => {
              const result = await request({ type: 'startThread', projectId: project.id, text })
              router.dismiss()
              router.push({ pathname: '/thread/[threadId]', params: { threadId: result.threadId } })
            }}
          />
          <Txt variant='caption' tone='secondary' style={{ paddingHorizontal: 6 }}>
            <Trans>The desktop starts the thread with its default agent and settings for this project.</Trans>
          </Txt>
        </View>
      </View>
    )
  }

  if (asksEnvironment && environment === undefined) {
    return (
      <View style={{ flex: 1 }}>
        <SheetHeader title={t`Choose environment`} />
        <FlatList
          data={environments}
          keyExtractor={(item) => item ?? ''}
          contentContainerStyle={{ paddingBottom: insets.bottom + 40 }}
          ListHeaderComponent={
            <Txt variant='caption' tone='secondary' style={{ paddingHorizontal: 34, paddingBottom: 10 }}>
              <Trans>Which environment runs the new thread?</Trans>
            </Txt>
          }
          renderItem={({ item, index }) => (
            <EnvironmentRow
              name={environmentLabel(item)}
              count={
                projects.filter((candidate) => !candidate.archived && (candidate.environmentName ?? null) === item)
                  .length
              }
              first={index === 0}
              last={index === environments.length - 1}
              onPress={() => setEnvironment(item)}
            />
          )}
        />
      </View>
    )
  }

  const chosenName = environment === undefined ? '' : environmentLabel(environment)
  return (
    <KeyboardAvoidingView behavior={process.env.EXPO_OS === 'ios' ? 'padding' : undefined} style={{ flex: 1 }}>
      <View style={{ flex: 1 }}>
        <SheetHeader
          title={asksEnvironment ? t`Projects on ${chosenName}` : t`Choose project`}
          left={
            asksEnvironment ? (
              <GlassCircle
                icon='chevronLeft'
                label={t`Choose another environment`}
                onPress={() => setEnvironment(undefined)}
              />
            ) : undefined
          }
        />
        <FlatList
          data={visible}
          keyExtractor={(item) => item.id}
          keyboardShouldPersistTaps='handled'
          keyboardDismissMode='on-drag'
          contentContainerStyle={{ paddingBottom: insets.bottom + 100 }}
          renderItem={({ item, index }) => (
            <ProjectRow
              project={item}
              first={index === 0}
              last={index === visible.length - 1}
              onPress={() => setProject(item)}
            />
          )}
          ListEmptyComponent={
            <Txt tone='secondary' style={{ textAlign: 'center', paddingTop: 40, paddingHorizontal: 40 }}>
              {projects.length === 0
                ? connected
                  ? t`No projects on this desktop yet. Add one in Mood Code on the desktop.`
                  : t`Connect to the desktop to see its projects.`
                : t`No project matches.`}
            </Txt>
          }
        />
        <View
          style={{ position: 'absolute', left: 28, right: 28, bottom: keyboard ? 8 : Math.max(insets.bottom, 12) + 8 }}
        >
          <SearchField value={query} onChangeText={setQuery} placeholder={t`Search projects`} />
        </View>
      </View>
    </KeyboardAvoidingView>
  )
}
