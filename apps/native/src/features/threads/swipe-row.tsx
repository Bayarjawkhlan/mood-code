import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react'

import { type AccessibilityActionEvent, Pressable, StyleSheet, View } from 'react-native'

import { type MenuAction, MenuView } from '@expo/ui/community/menu'
import { useLingui } from '@lingui/react/macro'
import type { ThreadSummary } from '@mood-code/protocol'
import * as Haptics from 'expo-haptics'
import { GestureDetector, usePanGesture } from 'react-native-gesture-handler'
import Animated, {
  type SharedValue,
  interpolate,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming
} from 'react-native-reanimated'
import { scheduleOnRN } from 'react-native-worklets'

import { Icon, type IconName } from '@/components/icon'
import { Txt } from '@/components/text'
import {
  fork,
  markUnread,
  openRename,
  pin,
  refreshSnoozeOptions,
  settle,
  snooze,
  wake
} from '@/features/threads/thread-actions'
import { rowAllows } from '@/features/threads/utils'
import { showActions } from '@/lib/action-sheet'
import { readableTextOn } from '@/lib/color'
import { openThread } from '@/lib/open-thread'
import { useThreads } from '@/stores/threads'
import { useTheme } from '@/theme/use-theme'

const EDGE = 8
const PILL_GAP = 14
const LABEL_GAP = 6
const LABEL_HEIGHT = 17
const SPRING = { damping: 22, stiffness: 240, mass: 0.8 }

// Settled rows and a bot's rows are low, so their buttons are smaller and the label is only spoken.
const METRICS = {
  regular: { circle: 52, slot: 74, icon: 22, column: 52 + LABEL_GAP + LABEL_HEIGHT, labels: true },
  compact: { circle: 34, slot: 50, icon: 16, column: 34, labels: false }
}

type Metrics = (typeof METRICS)[keyof typeof METRICS]

function isSettled(thread: ThreadSummary) {
  return thread.status === 'settled' || thread.settledAt !== null
}

function Circle({ metrics, fill, children }: { metrics: Metrics; fill: string; children: ReactNode }) {
  return (
    <View
      style={{
        width: metrics.circle,
        height: metrics.circle,
        borderRadius: metrics.circle / 2,
        backgroundColor: fill,
        alignItems: 'center',
        justifyContent: 'center'
      }}
    >
      {children}
    </View>
  )
}

function SlotLabel({ label }: { label: string }) {
  return (
    <Txt variant='caption' tone='secondary' numberOfLines={1} style={{ marginTop: LABEL_GAP, height: LABEL_HEIGHT }}>
      {label}
    </Txt>
  )
}

function SnoozeSlot({ thread, metrics, onDone }: { thread: ThreadSummary; metrics: Metrics; onDone: () => void }) {
  const theme = useTheme()
  const { t } = useLingui()
  const options = useThreads((state) => state.snoozeOptions)
  const actions: MenuAction[] =
    options.length > 0
      ? options.map((option) => ({ id: option.id, title: option.label }))
      : [{ id: 'none', title: t`The desktop has no snooze options set.`, attributes: { disabled: true } }]
  return (
    <MenuView
      title={t`Snooze until`}
      actions={actions}
      colorScheme={theme.scheme}
      onPressAction={({ nativeEvent }) => {
        const option = options.find((candidate) => candidate.id === nativeEvent.event)
        if (!option) return
        void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light)
        onDone()
        void snooze(thread, option)
      }}
    >
      <View
        accessible
        accessibilityRole='button'
        accessibilityLabel={t`Snooze`}
        style={{ width: metrics.slot, height: metrics.column, alignItems: 'center' }}
      >
        <Circle metrics={metrics} fill={theme.selected}>
          <Icon name='clock' size={metrics.icon} color={theme.text} weight='semibold' />
        </Circle>
        {metrics.labels ? <SlotLabel label={t`Snooze`} /> : null}
      </View>
    </MenuView>
  )
}

type ButtonSlotProps = {
  metrics: Metrics
  label: string
  icon: IconName
  fill: string
  iconColor: string
  fade?: SharedValue<number>
  onPress: () => void
}

function ButtonSlot({ metrics, label, icon, fill, iconColor, fade, onPress }: ButtonSlotProps) {
  const fadeStyle = useAnimatedStyle(() => ({ opacity: fade ? 1 - fade.get() : 1 }))
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole='button'
      accessibilityLabel={label}
      style={({ pressed }) => ({
        width: metrics.slot,
        height: metrics.column,
        alignItems: 'center',
        opacity: pressed ? 0.7 : 1
      })}
    >
      <Circle metrics={metrics} fill={fill}>
        <Animated.View style={fadeStyle}>
          <Icon name={icon} size={metrics.icon} color={iconColor} weight='semibold' />
        </Animated.View>
      </Circle>
      {metrics.labels ? (
        <Animated.View style={fadeStyle}>
          <SlotLabel label={label} />
        </Animated.View>
      ) : null}
    </Pressable>
  )
}

export function useRowAccessibilityActions(thread: ThreadSummary) {
  const { t } = useLingui()
  const unreadAction = thread.unread
    ? { name: 'markRead', label: t`Mark as read` }
    : { name: 'markUnread', label: t`Mark as unread` }
  const threadActions = [
    ...(thread.actions?.rename ? [{ name: 'rename', label: t`Rename` }] : []),
    ...(thread.actions?.pin ? [{ name: 'pin', label: thread.pinned ? t`Unpin` : t`Pin` }] : []),
    ...(thread.actions?.fork ? [{ name: 'fork', label: t`Fork` }] : [])
  ]
  const allows = rowAllows(thread)
  const snoozeAction =
    thread.status === 'snoozed' ? { name: 'wake', label: t`Wake` } : { name: 'snooze', label: t`Snooze` }
  const accessibilityActions = isSettled(thread)
    ? [{ name: 'restore', label: t`Restore` }, unreadAction, ...threadActions]
    : [
        ...(allows.settle ? [{ name: 'settle', label: t`Settle` }] : []),
        ...(allows.snooze ? [snoozeAction] : []),
        unreadAction,
        ...threadActions
      ]
  const onAccessibilityAction = ({ nativeEvent }: AccessibilityActionEvent) => {
    switch (nativeEvent.actionName) {
      case 'rename':
        return openRename(thread.id)
      case 'pin':
        return void pin(thread, !thread.pinned)
      case 'fork':
        return void fork(thread, null, openThread)
      case 'markRead':
        return void markUnread(thread, false)
      case 'markUnread':
        return void markUnread(thread, true)
      case 'restore':
        return void settle(thread, false)
      case 'settle':
        return void settle(thread, true)
      case 'wake':
        return void wake(thread)
      case 'snooze':
        // A native menu opens only from a tap on its button, so assistive technology gets the action sheet.
        return showActions(
          t`Snooze until`,
          useThreads
            .getState()
            .snoozeOptions.map((option) => ({ label: option.label, onPress: () => void snooze(thread, option) })),
          thread.title
        )
    }
  }
  return { accessibilityActions, onAccessibilityAction }
}

// The button a full swipe presses: Settle in the thread list, Mark as read or unread in the Inbox.
export type SwipePrimary = 'settle' | 'read'

type SwipeRowProps = { thread: ThreadSummary; primary?: SwipePrimary; compact?: boolean; children: ReactNode }

export function SwipeRow({ thread, primary = 'settle', compact = false, children }: SwipeRowProps) {
  const theme = useTheme()
  const { t } = useLingui()
  const translation = useSharedValue(0)
  const start = useSharedValue(0)
  const width = useSharedValue(0)
  const full = useSharedValue(0)
  const expanded = useSharedValue(0)
  const [revealed, setRevealed] = useState(false)
  const [open, setOpen] = useState(false)

  const settled = isSettled(thread)
  const snoozed = thread.status === 'snoozed'
  const metrics = settled || compact ? METRICS.compact : METRICS.regular
  const allows = rowAllows(thread)
  const canSnooze = !settled && allows.snooze
  const slots = canSnooze ? 2 : 1
  const panel = slots * metrics.slot + EDGE
  const onTint = readableTextOn(theme.tint)
  const reads = primary === 'read' || !allows.settle
  const primaryLabel = reads ? (thread.unread ? t`Mark as read` : t`Mark as unread`) : settled ? t`Restore` : t`Settle`
  const primaryIcon: IconName = reads ? (thread.unread ? 'markRead' : 'markUnread') : settled ? 'restore' : 'check'

  const reveal = () => {
    setRevealed(true)
    if (canSnooze && !snoozed) void refreshSnoozeOptions()
  }

  const hide = () => {
    setRevealed(false)
    setOpen(false)
  }

  const close = () => {
    setOpen(false)
    full.set(0)
    expanded.set(withTiming(0, { duration: 150 }))
    translation.set(
      withSpring(0, SPRING, (finished) => {
        if (finished) scheduleOnRN(hide)
      })
    )
  }

  const runPrimary = async () => {
    if (reads) await markUnread(thread, !thread.unread)
    else await settle(thread, !settled)
    close()
  }

  const pressPrimary = () => {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light)
    void runPrimary()
  }

  // The gesture's config is sent to the native handler whenever it changes, so it stays stable while a row
  // re-renders mid-swipe and reaches the latest thread through this ref.
  const latest = useRef({ reveal, runPrimary })
  useEffect(() => {
    latest.current = { reveal, runPrimary }
  })

  const pan = usePanGesture(
    useMemo(() => {
      const onReveal = () => latest.current.reveal()
      const onFullSwipe = () => void latest.current.runPrimary()
      const onThreshold = () => void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium)
      const onHidden = () => {
        setRevealed(false)
        setOpen(false)
      }
      return {
        // A right swipe closes an open row and otherwise belongs to the drawer, whose pan starts later than this one.
        ...(open ? { activeOffsetX: [-8, 8] as [number, number] } : { activeOffsetX: -12, failOffsetX: 8 }),
        failOffsetY: [-12, 12] as [number, number],
        onActivate: () => {
          'worklet'
          start.set(translation.get())
          scheduleOnRN(onReveal)
        },
        onUpdate: (event: { translationX: number }) => {
          'worklet'
          const next = Math.min(0, start.get() + event.translationX)
          translation.set(next)
          const isFull = -next > Math.max(panel + 64, width.get() * 0.55)
          if (isFull === (full.get() === 1)) return
          full.set(isFull ? 1 : 0)
          expanded.set(withSpring(isFull ? 1 : 0, SPRING))
          if (isFull) scheduleOnRN(onThreshold)
        },
        onDeactivate: (event: { velocityX: number }) => {
          'worklet'
          if (full.get() === 1) {
            translation.set(withTiming(-width.get(), { duration: 200 }))
            scheduleOnRN(onFullSwipe)
            return
          }
          if (translation.get() + event.velocityX * 0.15 < -panel / 2) {
            translation.set(withSpring(-panel, SPRING))
            scheduleOnRN(setOpen, true)
            return
          }
          translation.set(
            withSpring(0, SPRING, (finished) => {
              if (finished) scheduleOnRN(onHidden)
            })
          )
        }
      }
    }, [open, panel, start, translation, width, full, expanded])
  )

  const rowStyle = useAnimatedStyle(() => ({ transform: [{ translateX: translation.get() }] }))
  const slotStyle = useAnimatedStyle(() => {
    const progress = Math.min(1, -translation.get() / panel)
    return { opacity: progress, transform: [{ scale: interpolate(progress, [0, 1], [0.6, 1]) }] }
  })
  const secondaryStyle = useAnimatedStyle(() => ({ opacity: 1 - expanded.get() }))
  // The wide pill is a capsule whose left end follows the row, clipped at the primary circle's centre so the
  // circle's own right half closes it. It moves by transform only, so nothing lays out again while dragging.
  const clipStyle = useAnimatedStyle(() => ({
    width: width.get() - EDGE - slots * metrics.slot + metrics.slot / 2
  }))
  const pillStyle = useAnimatedStyle(() => {
    const circleLeft = width.get() - EDGE - slots * metrics.slot + (metrics.slot - metrics.circle) / 2
    const target = Math.min(width.get() + translation.get() + PILL_GAP, circleLeft)
    return {
      width: width.get(),
      opacity: expanded.get() > 0.01 ? 1 : 0,
      transform: [{ translateX: circleLeft + expanded.get() * (target - circleLeft) }]
    }
  })

  return (
    <View onLayout={(event) => width.set(event.nativeEvent.layout.width)} style={{ overflow: 'hidden' }}>
      {revealed ? (
        <>
          <View
            style={[
              StyleSheet.absoluteFill,
              { flexDirection: 'row', justifyContent: 'flex-end', alignItems: 'center', paddingRight: EDGE }
            ]}
          >
            <Animated.View style={slotStyle}>
              <ButtonSlot
                metrics={metrics}
                label={primaryLabel}
                icon={primaryIcon}
                fill={theme.tint}
                iconColor={onTint}
                fade={expanded}
                onPress={pressPrimary}
              />
            </Animated.View>
            {canSnooze ? (
              <Animated.View style={[slotStyle, secondaryStyle]}>
                {snoozed ? (
                  <ButtonSlot
                    metrics={metrics}
                    label={t`Wake`}
                    icon='refresh'
                    fill={theme.selected}
                    iconColor={theme.text}
                    onPress={() => {
                      close()
                      void wake(thread)
                    }}
                  />
                ) : (
                  <SnoozeSlot thread={thread} metrics={metrics} onDone={close} />
                )}
              </Animated.View>
            ) : null}
          </View>
          <View pointerEvents='none' style={[StyleSheet.absoluteFill, { justifyContent: 'center' }]}>
            <View style={{ height: metrics.column }}>
              <Animated.View style={[{ height: metrics.circle, overflow: 'hidden' }, clipStyle]}>
                <Animated.View
                  style={[
                    {
                      position: 'absolute',
                      left: 0,
                      height: metrics.circle,
                      borderRadius: metrics.circle / 2,
                      backgroundColor: theme.tint,
                      justifyContent: 'center',
                      paddingLeft: (metrics.circle - metrics.icon) / 2
                    },
                    pillStyle
                  ]}
                >
                  <Icon name={primaryIcon} size={metrics.icon} color={onTint} weight='semibold' />
                </Animated.View>
              </Animated.View>
            </View>
          </View>
        </>
      ) : null}
      <GestureDetector gesture={pan} touchAction='pan-y'>
        <Animated.View style={[{ backgroundColor: theme.background }, rowStyle]}>
          {children}
          {open ? (
            <Pressable
              onPress={close}
              accessibilityRole='button'
              accessibilityLabel={t`Close actions`}
              style={StyleSheet.absoluteFill}
            />
          ) : null}
        </Animated.View>
      </GestureDetector>
    </View>
  )
}
