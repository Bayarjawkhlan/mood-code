import { memo } from 'react'

import { Pressable, View } from 'react-native'

import { MenuView } from '@expo/ui/community/menu'
import { useLingui } from '@lingui/react/macro'

import { Icon } from '@/components/icon'
import { Txt } from '@/components/text'
import { confirmDeleteNote, editNote } from '@/features/notes/actions'
import { linesLabel } from '@/features/notes/labels'
import type { ReviewNote } from '@/stores/notes'
import { HAIRLINE, RADIUS } from '@/theme/identity'
import { useTheme } from '@/theme/use-theme'

type Props = { threadId: string; note: ReviewNote }

export const NoteCard = memo(function NoteCard({ threadId, note }: Props) {
  const theme = useTheme()
  const { t } = useLingui()
  const lines = linesLabel(t, note)
  return (
    <View
      style={{
        flexDirection: 'row',
        marginVertical: 6,
        marginLeft: 12,
        marginRight: 12,
        borderRadius: RADIUS,
        borderWidth: HAIRLINE,
        borderColor: theme.line2,
        borderLeftWidth: 3,
        borderLeftColor: theme.tint,
        backgroundColor: theme.surfaceGroup
      }}
    >
      <Pressable
        onPress={() => editNote(threadId, note)}
        accessibilityRole='button'
        accessibilityHint={t`Edits the note`}
        style={({ pressed }) => ({ flex: 1, minHeight: 44, padding: 12, gap: 2, opacity: pressed ? 0.6 : 1 })}
      >
        <Txt variant='label' tone='secondary'>
          {lines}
        </Txt>
        <Txt variant='small'>{note.text}</Txt>
      </Pressable>
      <MenuView
        title={lines}
        actions={[
          { id: 'edit', title: t`Edit`, image: 'pencil' },
          { id: 'delete', title: t`Delete note`, image: 'trash', attributes: { destructive: true } }
        ]}
        colorScheme={theme.scheme}
        onPressAction={({ nativeEvent }) => {
          if (nativeEvent.event === 'edit') editNote(threadId, note)
          if (nativeEvent.event === 'delete') confirmDeleteNote(threadId, note)
        }}
      >
        <View
          accessible
          accessibilityRole='button'
          accessibilityLabel={t`Note actions`}
          style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}
        >
          <Icon name='ellipsis' size={17} color={theme.textSecondary} />
        </View>
      </MenuView>
    </View>
  )
})
