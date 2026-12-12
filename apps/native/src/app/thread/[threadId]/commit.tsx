import { useCallback, useEffect, useRef, useState } from 'react'

import { ActivityIndicator, KeyboardAvoidingView, Pressable, ScrollView, TextInput, View } from 'react-native'

import { Plural, useLingui } from '@lingui/react/macro'
import type { GitCommitPlan } from '@mood-code/protocol'
import * as Haptics from 'expo-haptics'
import { router, useLocalSearchParams } from 'expo-router'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { Button } from '@/components/button'
import { GlassCircle } from '@/components/glass'
import { GroupCard, SectionHeader } from '@/components/grouped'
import { Icon } from '@/components/icon'
import { SheetHeader } from '@/components/sheet-header'
import { StateView } from '@/components/state-view'
import { Txt } from '@/components/text'
import { commitChanges, generateCommitMessage, loadGitStatus } from '@/features/git/actions'
import { ChangeRow } from '@/features/git/change-row'
import { keepChosen } from '@/features/git/utils'
import { useConnection } from '@/stores/connection'
import { useGitStatus } from '@/stores/git'
import { useThread } from '@/stores/threads'
import { FONTS } from '@/theme/fonts'
import { RADIUS } from '@/theme/identity'
import { useTheme } from '@/theme/use-theme'

const PLANS: readonly GitCommitPlan[] = ['commit', 'commitPush', 'createPr']

export default function CommitSheet() {
  const theme = useTheme()
  const { t } = useLingui()
  const insets = useSafeAreaInsets()
  const params = useLocalSearchParams<{ threadId: string; plan?: string }>()
  const threadId = params.threadId
  const plan = PLANS.find((candidate) => candidate === params.plan) ?? 'commitPush'
  const thread = useThread(threadId)
  const status = useGitStatus(threadId)
  const connected = useConnection((state) => state.status.kind === 'connected')
  const known = useRef<Set<string>>(new Set())
  const [chosen, setChosen] = useState<Set<string> | null>(null)
  const [message, setMessage] = useState('')
  const [generating, setGenerating] = useState(false)
  const [working, setWorking] = useState<GitCommitPlan | null>(null)

  useEffect(() => {
    void loadGitStatus(threadId)
  }, [threadId])

  useEffect(() => {
    if (!status) return
    setChosen((previous) => keepChosen(previous, status.files, known.current))
    known.current = new Set(status.files.map((file) => file.path))
  }, [status])

  const toggle = useCallback((path: string) => {
    void Haptics.selectionAsync()
    setChosen((previous) => {
      const next = new Set(previous)
      if (next.has(path)) next.delete(path)
      else next.add(path)
      return next
    })
  }, [])

  const files = status?.files ?? []
  const picked = chosen ?? new Set<string>()
  const allChosen = files.length > 0 && files.every((file) => picked.has(file.path))
  const running = thread?.status === 'running'
  const busy = working !== null || generating
  const disabled = running || !connected || busy || picked.size === 0
  const branch = status?.branch ?? t`Detached HEAD`
  const onDefault = status?.branch !== null && status?.branch === status?.defaultBranch
  const pickedCount = picked.size
  const totalCount = files.length

  const generate = async () => {
    setGenerating(true)
    const written = await generateCommitMessage(threadId)
    setGenerating(false)
    if (written !== null) setMessage(written)
  }

  const commit = async (next: GitCommitPlan) => {
    setWorking(next)
    const paths = allChosen ? null : files.filter((file) => picked.has(file.path)).map((file) => file.path)
    const done = await commitChanges(threadId, message, paths, next)
    setWorking(null)
    if (done) router.back()
  }

  const chooseAll = () => {
    void Haptics.selectionAsync()
    setChosen(allChosen ? new Set() : new Set(files.map((file) => file.path)))
  }

  const label = (next: GitCommitPlan) => {
    if (working === next) {
      if (next === 'commit') return message.trim() === '' ? t`Writing and committing…` : t`Committing…`
      return t`Committing and pushing…`
    }
    if (next === 'commit') return t`Commit`
    if (next === 'commitPush') return t`Commit & push`
    return t`Commit, push & PR`
  }

  const buttons: GitCommitPlan[] = plan === 'createPr' ? ['createPr', 'commitPush', 'commit'] : ['commitPush', 'commit']

  return (
    <KeyboardAvoidingView behavior={process.env.EXPO_OS === 'ios' ? 'padding' : undefined} style={{ flex: 1 }}>
      <ScrollView keyboardShouldPersistTaps='handled' contentContainerStyle={{ paddingBottom: insets.bottom + 24 }}>
        <SheetHeader
          title={t`Commit`}
          left={<GlassCircle icon='close' label={t`Cancel`} onPress={() => router.back()} />}
        />
        {!status ? (
          <StateView loading message={t`Reading the changes…`} />
        ) : (
          <View style={{ gap: 12 }}>
            <View style={{ paddingHorizontal: 20, gap: 4 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                <Icon name='branch' size={14} color={theme.textSecondary} />
                <Txt variant='meta' tone='secondary' numberOfLines={1} style={{ flex: 1 }}>
                  {branch}
                </Txt>
              </View>
              {onDefault ? (
                <Txt variant='caption' color={theme.warning}>
                  {t`This commits straight to ${branch}, the default branch.`}
                </Txt>
              ) : null}
              {running ? (
                <Txt variant='caption' tone='secondary'>
                  {t`The agent is working. Commit after this turn.`}
                </Txt>
              ) : null}
            </View>
            <View style={{ paddingHorizontal: 20, gap: 8 }}>
              <TextInput
                value={message}
                onChangeText={setMessage}
                placeholder={t`Commit message. Leave it empty to have one written.`}
                placeholderTextColor={theme.textTertiary}
                multiline
                editable={!generating}
                textAlignVertical='top'
                accessibilityLabel={t`Commit message`}
                style={{
                  minHeight: 96,
                  maxHeight: 220,
                  padding: 14,
                  borderRadius: RADIUS,
                  backgroundColor: theme.surfaceGroup,
                  color: theme.text,
                  fontFamily: FONTS.mono,
                  fontSize: 14
                }}
              />
              <Pressable
                onPress={() => void generate()}
                disabled={busy || !connected}
                accessibilityRole='button'
                accessibilityLabel={t`Generate a commit message`}
                hitSlop={8}
                style={({ pressed }) => ({
                  alignSelf: 'flex-start',
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 6,
                  opacity: busy || !connected ? 0.5 : pressed ? 0.6 : 1
                })}
              >
                {generating ? (
                  <ActivityIndicator size='small' color={theme.tint} />
                ) : (
                  <Icon name='sparkles' size={15} color={theme.tint} />
                )}
                <Txt variant='meta' weight='semibold' color={theme.tint}>
                  {generating ? t`Writing…` : t`Generate`}
                </Txt>
              </Pressable>
            </View>
            <View style={{ paddingHorizontal: 20 }}>
              {buttons.map((next, index) => (
                <Button
                  key={next}
                  label={label(next)}
                  kind={index === 0 ? 'primary' : 'secondary'}
                  grow
                  disabled={disabled}
                  onPress={() => void commit(next)}
                />
              ))}
            </View>
            <View style={{ flexDirection: 'row', alignItems: 'center', paddingRight: 23 }}>
              <View style={{ flex: 1 }}>
                <SectionHeader title={t`Files · ${pickedCount} of ${totalCount}`} />
              </View>
              <Pressable onPress={chooseAll} accessibilityRole='button' hitSlop={8} style={{ paddingTop: 14 }}>
                <Txt variant='meta' color={theme.tint}>
                  {allChosen ? t`Choose none` : t`Choose all`}
                </Txt>
              </Pressable>
            </View>
            <GroupCard>
              {files.map((file, index) => (
                <ChangeRow
                  key={file.path}
                  file={file}
                  last={index === files.length - 1}
                  chosen={picked.has(file.path)}
                  onPress={toggle}
                />
              ))}
            </GroupCard>
            {status.omitted > 0 ? (
              <Txt variant='caption' tone='tertiary' style={{ paddingHorizontal: 23 }}>
                <Plural
                  value={status.omitted}
                  one='# more file is not listed; with every file chosen it is committed too.'
                  other='# more files are not listed; with every file chosen they are committed too.'
                />
              </Txt>
            ) : null}
          </View>
        )}
      </ScrollView>
    </KeyboardAvoidingView>
  )
}
