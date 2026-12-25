import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react'

import { FlatList, Pressable, View } from 'react-native'

import { Trans, useLingui } from '@lingui/react/macro'
import {
  CAPABILITY_COMPOSER,
  CAPABILITY_NEW_THREAD,
  CAPABILITY_WORKTREE,
  type ComposerTarget,
  type ModelPick,
  type ProjectView,
  type ProviderView
} from '@mood-code/protocol'
import { router, useLocalSearchParams } from 'expo-router'
import Animated, {
  SlideInLeft,
  SlideInRight,
  SlideOutLeft,
  SlideOutRight,
  useAnimatedStyle
} from 'react-native-reanimated'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { GlassCircle } from '@/components/glass'
import { Icon } from '@/components/icon'
import { ProjectIcon } from '@/components/project-icon'
import { SearchField } from '@/components/search-field'
import { SheetHeader } from '@/components/sheet-header'
import { Txt } from '@/components/text'
import { request } from '@/connection/session'
import { Composer } from '@/features/chat/composer'
import { ModelMenu } from '@/features/threads/model-menu'
import { environmentNames } from '@/features/threads/utils'
import { openThread } from '@/lib/open-thread'
import { type PickedImage, promptImages } from '@/lib/pick-images'
import { useKeyboardHeight } from '@/lib/use-keyboard-height'
import { useCapability, useConnection } from '@/stores/connection'
import { useThreads } from '@/stores/threads'
import { seedTranscript, transcriptKey } from '@/stores/transcripts'
import { RADIUS } from '@/theme/identity'
import { useTheme } from '@/theme/use-theme'

// undefined while choosing; null is "No project".
type Target = ProjectView | null | undefined

type Options = { providers: ProviderView[]; branch: string | null; worktreeDefault: boolean }

const STEP_MS = 380
// The sheet's gap under the status bar and its header.
const SHEET_HEADER = 88

function shortenPath(path: string) {
  return path.replace(/^\/Users\/[^/]+/, '~').replace(/^\/home\/[^/]+/, '~')
}

function Row({
  leading,
  title,
  subtitle,
  first,
  last,
  label,
  onPress
}: {
  leading: ReactNode
  title: string
  subtitle: string
  first: boolean
  last: boolean
  label: string
  onPress: () => void
}) {
  const theme = useTheme()
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole='button'
      accessibilityLabel={label}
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
          minHeight: 64,
          paddingLeft: 18,
          paddingRight: 16,
          gap: 14
        }}
      >
        <View style={{ width: 20, alignItems: 'center' }}>{leading}</View>
        <View style={{ flex: 1, paddingVertical: 11, gap: 1 }}>
          <Txt weight='semibold' numberOfLines={2}>
            {title}
          </Txt>
          <Txt variant='meta' tone='secondary' numberOfLines={1} ellipsizeMode='middle'>
            {subtitle}
          </Txt>
        </View>
        <Icon name='chevronRight' size={13} color={theme.chevron} weight='semibold' />
      </View>
      {last ? null : <View style={{ height: 0.5, backgroundColor: theme.separator, marginLeft: 52 }} />}
    </Pressable>
  )
}

function CancelButton({ onPress }: { onPress: () => void }) {
  const theme = useTheme()
  const { t } = useLingui()
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole='button'
      accessibilityLabel={t`Cancel`}
      hitSlop={6}
      style={({ pressed }) => ({
        height: 44,
        paddingHorizontal: 18,
        borderRadius: RADIUS,
        justifyContent: 'center',
        backgroundColor: theme.surfaceGroup,
        opacity: pressed ? 0.6 : 1
      })}
    >
      <Txt weight='medium'>{t`Cancel`}</Txt>
    </Pressable>
  )
}

export default function NewThreadSheet() {
  const theme = useTheme()
  const insets = useSafeAreaInsets()
  const { t } = useLingui()
  const projects = useThreads((state) => state.projects)
  const connected = useConnection((state) => state.status.kind === 'connected')
  const machineName = useConnection((state) => state.hello?.machineName ?? '')
  const canStart = useCapability(CAPABILITY_NEW_THREAD)
  const canWorktree = useCapability(CAPABILITY_WORKTREE)
  const canCompose = useCapability(CAPABILITY_COMPOSER)

  // Set when the sheet opens with a text already written, from an issue.
  const {
    projectId: givenId,
    draft,
    textBy
  } = useLocalSearchParams<{
    projectId?: string
    draft?: string
    textBy?: string
  }>()
  const [given] = useState(() => projects.find((project) => project.id === givenId))
  const [query, setQuery] = useState('')
  const [target, setTarget] = useState<Target>(given)
  const [forward, setForward] = useState(true)
  const [options, setOptions] = useState<Options>({ providers: [], branch: null, worktreeDefault: false })
  const [pick, setPick] = useState<ModelPick | null>(null)
  const [inWorktree, setInWorktree] = useState(false)
  const loadFor = useRef(0)
  const keyboard = useKeyboardHeight()

  const restingGap = Math.max(insets.bottom, 12)
  const lift = useAnimatedStyle(() => ({ transform: [{ translateY: -Math.max(0, keyboard.get() - restingGap) }] }))

  const environments = useMemo(() => environmentNames(projects), [projects])
  const showEnvironments = environments.length > 1
  const choosing = target === undefined

  const projectId = target?.id
  const providerId = pick?.providerId
  const composerTarget = useMemo((): ComposerTarget | undefined => {
    if (!canCompose) return undefined
    return { type: 'newThread', ...(projectId && { projectId }), ...(providerId && { providerId }) }
  }, [canCompose, projectId, providerId])

  const visible = useMemo(() => {
    const needle = query.trim().toLowerCase()
    return projects
      .filter((item) => !item.archived)
      .filter((item) => !needle || item.name.toLowerCase().includes(needle) || item.path.toLowerCase().includes(needle))
      .sort(
        (a, b) =>
          (a.environmentName ?? '').localeCompare(b.environmentName ?? '') ||
          Number(b.pinned) - Number(a.pinned) ||
          a.name.localeCompare(b.name)
      )
  }, [projects, query])

  const showNoProject = canStart && query.trim() === ''

  // Options belong to the project; an answer for one chosen before is dropped.
  const loadOptions = (next: ProjectView | null) => {
    const ticket = ++loadFor.current
    setOptions({ providers: [], branch: null, worktreeDefault: false })
    setPick(null)
    setInWorktree(false)
    if (!canStart || !connected) return
    request({ type: 'newThreadOptions', ...(next ? { projectId: next.id } : {}) })
      .then((result) => {
        if (ticket !== loadFor.current) return
        const worktreeDefault = result.worktreeDefault === true
        setOptions({ providers: result.providers, branch: result.branch, worktreeDefault })
        setPick(result.choice)
        setInWorktree(worktreeDefault && result.branch !== null)
      })
      .catch(() => {
        // The desktop still starts the thread with its own default model; only the menu and branch are missing.
      })
  }

  const loadGiven = useRef(loadOptions)
  useEffect(() => {
    if (given) loadGiven.current(given)
  }, [given])

  const choose = (next: ProjectView | null) => {
    loadOptions(next)
    setForward(true)
    setTarget(next)
  }

  const back = () => {
    loadFor.current++
    setForward(false)
    setTarget(undefined)
  }

  const send = async (text: string, images: PickedImage[]) => {
    const worktreeBase = canWorktree && inWorktree && target ? options.branch : null
    const result = await request({
      type: 'startThread',
      ...(target ? { projectId: target.id } : {}),
      text,
      ...(canStart && pick ? { choice: pick } : {}),
      ...(images.length > 0 ? { images: promptImages(images) } : {}),
      ...(worktreeBase ? { worktreeBase } : {})
    })
    seedTranscript(transcriptKey(result.threadId), {
      kind: 'user',
      id: `local:${result.threadId}`,
      text,
      imageCount: images.length
    })
    openThread(result.threadId)
  }

  const environmentOf = (project: ProjectView | null) => project?.environmentName ?? machineName
  const entering = (forward ? SlideInRight : SlideInLeft).duration(STEP_MS)
  const exiting = (forward ? SlideOutLeft : SlideOutRight).duration(STEP_MS)

  if (choosing) {
    const rows: { key: string; project: ProjectView | null }[] = [
      ...(showNoProject ? [{ key: 'none', project: null }] : []),
      ...visible.map((project) => ({ key: project.id, project }))
    ]
    return (
      <Animated.View key='projects' entering={entering} exiting={exiting} style={{ flex: 1 }}>
        <FlatList
          data={rows}
          keyExtractor={(item) => item.key}
          keyboardShouldPersistTaps='handled'
          keyboardDismissMode='on-drag'
          contentContainerStyle={{ paddingBottom: insets.bottom + 100 }}
          ListHeaderComponent={<SheetHeader title={t`Choose project`} />}
          renderItem={({ item, index }) => {
            const project = item.project
            if (!project) {
              return (
                <View style={{ paddingBottom: 14 }}>
                  <Row
                    leading={<Icon name='bubble' size={18} color={theme.textSecondary} />}
                    title={t`No project`}
                    subtitle={t`Start a thread without a project`}
                    label={t`No project`}
                    first
                    last
                    onPress={() => choose(null)}
                  />
                </View>
              )
            }
            const projectIndex = showNoProject ? index - 1 : index
            const path = shortenPath(project.path)
            const environment = environmentOf(project)
            const name = project.name
            return (
              <Row
                leading={<ProjectIcon project={project} size={18} />}
                title={name}
                subtitle={showEnvironments ? `${environment} · ${path}` : path}
                label={showEnvironments ? t`${name} on ${environment}` : name}
                first={projectIndex === 0}
                last={projectIndex === visible.length - 1}
                onPress={() => choose(project)}
              />
            )
          }}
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
        <Animated.View style={[{ position: 'absolute', left: 28, right: 28, bottom: restingGap + 8 }, lift]}>
          <SearchField value={query} onChangeText={setQuery} placeholder={t`Search projects`} />
        </Animated.View>
      </Animated.View>
    )
  }

  const projectName = target?.name ?? ''
  const environment = environmentOf(target)
  const branch = options.branch

  return (
    <Animated.View key='compose' entering={entering} exiting={exiting} style={{ flex: 1 }}>
      <SheetHeader
        title={t`New thread`}
        left={<GlassCircle icon='chevronLeft' label={t`Choose another project`} onPress={back} />}
        right={<CancelButton onPress={() => router.dismiss()} />}
      />
      <View style={{ paddingHorizontal: 28, paddingTop: 8, alignItems: 'center', gap: 14 }}>
        <Txt
          weight='medium'
          accessibilityRole='header'
          style={{ fontSize: 28, lineHeight: 36, textAlign: 'center', letterSpacing: -0.3 }}
        >
          {target ? (
            <Trans>
              What should we build in{' '}
              <Txt
                weight='medium'
                onPress={back}
                accessibilityRole='link'
                accessibilityHint={t`Choose another project`}
                style={{ fontSize: 28, lineHeight: 36, textDecorationLine: 'underline' }}
              >
                {projectName}
              </Txt>
              ?
            </Trans>
          ) : (
            <Trans>What should we build?</Trans>
          )}
        </Txt>
        {environment ? (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 7 }}>
            <Icon name='laptop' size={16} color={theme.textSecondary} />
            <Txt variant='meta' tone='secondary'>
              <Trans>on {environment}</Trans>
            </Txt>
          </View>
        ) : null}
      </View>
      <Animated.View style={[{ position: 'absolute', left: 13, right: 13, bottom: restingGap + 4, gap: 12 }, lift]}>
        {target ? (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 18, paddingHorizontal: 18 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexShrink: 1 }}>
              <Icon name='folder' size={15} color={theme.textSecondary} />
              <Txt variant='meta' tone='secondary' numberOfLines={1} ellipsizeMode='middle' style={{ flexShrink: 1 }}>
                {shortenPath(target.path)}
              </Txt>
            </View>
            {branch && canWorktree ? (
              <Pressable
                onPress={() => setInWorktree((current) => !current)}
                accessibilityRole='switch'
                accessibilityState={{ checked: inWorktree }}
                accessibilityLabel={t`New worktree from ${branch}`}
                accessibilityHint={t`Starts the thread in its own checkout on a new branch`}
                hitSlop={8}
                style={({ pressed }) => ({
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 6,
                  flexShrink: 1,
                  opacity: pressed ? 0.6 : 1
                })}
              >
                <Icon name='branch' size={15} color={inWorktree ? theme.text : theme.textSecondary} />
                <Txt
                  variant='meta'
                  tone={inWorktree ? 'primary' : 'secondary'}
                  numberOfLines={1}
                  style={{ flexShrink: 1 }}
                >
                  {inWorktree ? t`New worktree from ${branch}` : branch}
                </Txt>
              </Pressable>
            ) : branch ? (
              <View
                accessible
                accessibilityLabel={t`Branch ${branch}`}
                style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexShrink: 1 }}
              >
                <Icon name='branch' size={15} color={theme.textSecondary} />
                <Txt variant='meta' tone='secondary' numberOfLines={1}>
                  {branch}
                </Txt>
              </View>
            ) : null}
          </View>
        ) : null}
        {textBy === undefined ? null : (
          <View style={{ flexDirection: 'row', gap: 8, paddingHorizontal: 18 }}>
            <Icon name='pencil' size={14} color={theme.textSecondary} style={{ marginTop: 2 }} />
            <Txt variant='caption' tone='secondary' style={{ flex: 1 }}>
              {t`The quoted text is by ${textBy}, and its agent is told so. Read it before you send it.`}
            </Txt>
          </View>
        )}
        <Composer
          threadId={draft}
          placeholder={t`Ask anything…`}
          inputLabel={t`First prompt`}
          sendLabel={t`Start thread`}
          failedTitle={t`Could not start the thread`}
          disabled={!connected}
          canAttach={canStart}
          autoFocus
          alwaysStacked
          target={composerTarget}
          menuTop={insets.top + SHEET_HEADER}
          accessory={
            pick && options.providers.length > 0 ? (
              <ModelMenu providers={options.providers} pick={pick} onPick={setPick} />
            ) : null
          }
          onSend={send}
        />
        {canStart ? null : (
          <Txt variant='caption' tone='secondary' style={{ paddingHorizontal: 18 }}>
            <Trans>The desktop starts the thread with its default agent and settings for this project.</Trans>
          </Txt>
        )}
      </Animated.View>
    </Animated.View>
  )
}
