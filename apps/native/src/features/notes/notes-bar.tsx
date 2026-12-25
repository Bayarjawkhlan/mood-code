import { useState } from 'react'

import { ActivityIndicator, Pressable, View } from 'react-native'

import { type MenuAction, MenuView } from '@expo/ui/community/menu'
import { plural } from '@lingui/core/macro'
import { useLingui } from '@lingui/react/macro'
import { router } from 'expo-router'
import Animated from 'react-native-reanimated'

import { Glass } from '@/components/glass'
import { Icon } from '@/components/icon'
import { Txt } from '@/components/text'
import { fileName } from '@/features/git/utils'
import { confirmDiscardNotes, sendNotes } from '@/features/notes/actions'
import { linesLabel } from '@/features/notes/labels'
import { appear, disappear } from '@/lib/motion'
import { useConnection } from '@/stores/connection'
import { jobOfNotes, useThreadNotes } from '@/stores/notes'
import { RADIUS } from '@/theme/identity'
import { useTheme } from '@/theme/use-theme'

export const NOTES_BAR_HEIGHT = 52
// Past this the button pushes the count out of the bar.
const MAX_SCALE = 1.3

export function NotesBar({ threadId }: { threadId: string }) {
  const theme = useTheme()
  const { t } = useLingui()
  const notes = useThreadNotes(threadId)
  const connected = useConnection((state) => state.status.kind === 'connected')
  const [sending, setSending] = useState(false)
  const jobId = jobOfNotes(threadId)
  const count = notes.length
  if (count === 0) return null

  const label = t`${plural(count, { one: '# note', other: '# notes' })}`
  const actions: MenuAction[] = [
    ...notes.map((note): MenuAction => ({
      id: note.id,
      title: `${fileName(note.path)} · ${linesLabel(t, note)}`,
      image: 'text.bubble'
    })),
    { id: 'discard', title: t`Discard all notes`, image: 'trash', attributes: { destructive: true } }
  ]

  const choose = (event: string) => {
    if (event === 'discard') {
      confirmDiscardNotes(threadId, notes)
      return
    }
    const note = notes.find((candidate) => candidate.id === event)
    if (!note) return
    if (jobId !== null) router.push({ pathname: '/job/[jobId]/diff', params: { jobId, path: note.path } })
    else router.push({ pathname: '/thread/[threadId]/diff', params: { threadId, path: note.path, ...note.scope } })
  }

  const send = async () => {
    if (jobId !== null) {
      router.push({ pathname: '/job/[jobId]/ask', params: { jobId } })
      return
    }
    setSending(true)
    await sendNotes(threadId, notes)
    setSending(false)
  }

  const disabled = sending || !connected

  return (
    <Animated.View entering={appear} exiting={disappear}>
      <Glass style={{ height: NOTES_BAR_HEIGHT, borderRadius: RADIUS }}>
        <View style={{ flex: 1, flexDirection: 'row', alignItems: 'center', paddingRight: 5 }}>
          <View style={{ flex: 1, alignItems: 'flex-start' }}>
            <MenuView
              title={label}
              actions={actions}
              colorScheme={theme.scheme}
              onPressAction={({ nativeEvent }) => choose(nativeEvent.event)}
            >
              <View
                accessible
                accessibilityRole='button'
                accessibilityLabel={label}
                accessibilityHint={t`Lists the notes`}
                style={{ height: 44, flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 14 }}
              >
                <Icon name='bubble' size={16} color={theme.text} />
                <Txt
                  variant='meta'
                  weight='medium'
                  maxFontSizeMultiplier={MAX_SCALE}
                  style={{ fontVariant: ['tabular-nums'] }}
                >
                  {label}
                </Txt>
                <Icon name='chevronUp' size={10} color={theme.textSecondary} weight='semibold' />
              </View>
            </MenuView>
          </View>
          <Pressable
            onPress={() => void send()}
            disabled={disabled}
            accessibilityRole='button'
            accessibilityState={{ disabled, busy: sending }}
            style={({ pressed }) => ({
              minWidth: 44,
              height: 42,
              paddingHorizontal: 16,
              borderRadius: RADIUS,
              flexDirection: 'row',
              alignItems: 'center',
              gap: 8,
              backgroundColor: theme.text,
              opacity: disabled ? 0.5 : pressed ? 0.75 : 1
            })}
          >
            {sending ? <ActivityIndicator size='small' color={theme.background} /> : null}
            <Txt variant='meta' weight='medium' color={theme.background} maxFontSizeMultiplier={MAX_SCALE}>
              {jobId === null ? t`Send to agent` : t`Ask for changes`}
            </Txt>
          </Pressable>
        </View>
      </Glass>
    </Animated.View>
  )
}
