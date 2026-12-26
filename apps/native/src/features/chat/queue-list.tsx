import { useState } from 'react'

import { Pressable, ScrollView, View } from 'react-native'

import { type MenuAction, MenuView } from '@expo/ui/community/menu'
import { useLingui } from '@lingui/react/macro'
import type { QueuedPromptView } from '@mood-code/protocol'
import * as Haptics from 'expo-haptics'
import { router } from 'expo-router'
import Animated from 'react-native-reanimated'

import { Icon } from '@/components/icon'
import { Txt } from '@/components/text'
import { appear } from '@/lib/motion'
import { HAIRLINE, RADIUS } from '@/theme/identity'
import { useTheme } from '@/theme/use-theme'

import { changeQueue } from './queue-actions'
import { moveTarget } from './queue-order'

const FOLD_OVER = 2
const MAX_HEIGHT = 230

type RowProps = {
  threadId: string
  item: QueuedPromptView
  queue: readonly QueuedPromptView[]
  running: boolean
}

function QueueRow({ threadId, item, queue, running }: RowProps) {
  const theme = useTheme()
  const { t } = useLingui()
  const queuedId = item.id
  const up = moveTarget(queue, queuedId, -1)
  const down = moveTarget(queue, queuedId, 1)
  const editable = !item.textTruncated
  const text = item.text.replace(/\s+/g, ' ').trim()

  const edit = () => router.push({ pathname: '/thread/[threadId]/queued', params: { threadId, queuedId } })

  const actions: MenuAction[] = [
    {
      id: 'edit',
      title: editable ? t`Edit` : t`Edit · too long for the phone`,
      image: 'pencil',
      attributes: { disabled: !editable }
    },
    { id: 'send', title: running ? t`Send now · stops this turn` : t`Send now`, image: 'arrow.up.circle' },
    { id: 'up', title: t`Move up`, image: 'arrow.up', attributes: { disabled: up === undefined } },
    { id: 'down', title: t`Move down`, image: 'arrow.down', attributes: { disabled: down === undefined } },
    { id: 'remove', title: t`Remove`, image: 'trash', attributes: { destructive: true } }
  ]

  const run = (id: string) => {
    if (id === 'edit') edit()
    if (id === 'send') void changeQueue({ type: 'sendQueuedNow', threadId, queuedId })
    if (id === 'up' && up !== undefined) void changeQueue({ type: 'moveQueued', threadId, queuedId, beforeId: up })
    if (id === 'down' && down !== undefined)
      void changeQueue({ type: 'moveQueued', threadId, queuedId, beforeId: down })
    if (id === 'remove') void changeQueue({ type: 'removeQueued', threadId, queuedId })
  }

  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', minHeight: 44, paddingLeft: 14 }}>
      <Pressable
        onPress={edit}
        disabled={!editable}
        accessibilityRole='button'
        accessibilityHint={t`Edits the queued message`}
        style={({ pressed }) => ({
          flex: 1,
          minHeight: 44,
          flexDirection: 'row',
          alignItems: 'center',
          gap: 8,
          paddingVertical: 6,
          opacity: pressed ? 0.6 : 1
        })}
      >
        {item.imageCount > 0 ? <Icon name='photo' size={14} color={theme.textSecondary} /> : null}
        <Txt variant='small' numberOfLines={2} style={{ flex: 1 }}>
          {text || t`Images only`}
        </Txt>
      </Pressable>
      <MenuView
        title={text.length > 60 ? `${text.slice(0, 60).trimEnd()}…` : text}
        actions={actions}
        colorScheme={theme.scheme}
        onPressAction={({ nativeEvent }) => run(nativeEvent.event)}
      >
        <View
          accessible
          accessibilityRole='button'
          accessibilityLabel={t`Queued message actions`}
          style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}
        >
          <Icon name='ellipsis' size={17} color={theme.textSecondary} />
        </View>
      </MenuView>
    </View>
  )
}

type Props = { threadId: string; queue: readonly QueuedPromptView[]; running: boolean }

export function QueueList({ threadId, queue, running }: Props) {
  const theme = useTheme()
  const { t } = useLingui()
  const [unfolded, setUnfolded] = useState(false)
  const count = queue.length
  const foldable = count > FOLD_OVER
  const open = !foldable || unfolded
  const next = queue[0]?.text.replace(/\s+/g, ' ').trim()

  return (
    <Animated.View
      entering={appear}
      style={{
        marginBottom: 8,
        borderRadius: RADIUS,
        borderWidth: HAIRLINE,
        borderColor: theme.line,
        backgroundColor: theme.panel,
        overflow: 'hidden'
      }}
    >
      <Pressable
        onPress={() => {
          void Haptics.selectionAsync()
          setUnfolded(!unfolded)
        }}
        disabled={!foldable}
        accessibilityRole={foldable ? 'button' : 'header'}
        accessibilityLabel={t`Queued ${count}`}
        accessibilityState={foldable ? { expanded: open } : undefined}
        style={({ pressed }) => ({
          minHeight: foldable ? 44 : 32,
          flexDirection: 'row',
          alignItems: 'center',
          gap: 10,
          paddingHorizontal: 14,
          opacity: pressed ? 0.6 : 1
        })}
      >
        <Txt variant='label' weight='medium' tone='secondary'>
          {t`Queued ${count}`}
        </Txt>
        <Txt variant='caption' tone='tertiary' numberOfLines={1} style={{ flex: 1 }}>
          {open ? (running ? t`sends when this turn ends` : '') : next}
        </Txt>
        {foldable ? (
          <Icon name={open ? 'chevronDown' : 'chevronUp'} size={12} color={theme.textSecondary} weight='semibold' />
        ) : null}
      </Pressable>
      {open ? (
        <ScrollView style={{ maxHeight: MAX_HEIGHT }} keyboardShouldPersistTaps='handled' bounces={false}>
          {queue.map((item) => (
            <View key={item.id} style={{ borderTopWidth: HAIRLINE, borderTopColor: theme.line }}>
              <QueueRow threadId={threadId} item={item} queue={queue} running={running} />
            </View>
          ))}
        </ScrollView>
      ) : null}
    </Animated.View>
  )
}
