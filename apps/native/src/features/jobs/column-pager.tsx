import { type ReactNode, useEffect, useMemo, useState } from 'react'

import { View, useWindowDimensions } from 'react-native'

import type { JobColumn } from '@mood-code/protocol'
import { GestureDetector, usePanGesture } from 'react-native-gesture-handler'
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated'
import { scheduleOnRN } from 'react-native-worklets'

import { JOB_COLUMNS } from '@/features/jobs/board'

const SETTLE_MS = 260
const LAST = JOB_COLUMNS.length - 1

type Props = {
  column: JobColumn
  onChange: (column: JobColumn) => void
  renderColumn: (column: JobColumn) => ReactNode
}

export function ColumnPager({ column, onChange, renderColumn }: Props) {
  const { width } = useWindowDimensions()
  const index = JOB_COLUMNS.indexOf(column)
  const [seen, setSeen] = useState<ReadonlySet<number>>(() => new Set([index]))
  const position = useSharedValue(index)
  const start = useSharedValue(index)

  useEffect(() => {
    position.set(withTiming(index, { duration: SETTLE_MS }))
  }, [index, position])

  const pan = usePanGesture(
    useMemo(() => {
      const show = (next: number) => {
        const chosen = JOB_COLUMNS[next]
        if (chosen) onChange(chosen)
      }
      const showNeighbours = () =>
        setSeen((known) => {
          const next = [index - 1, index, index + 1].filter((page) => page >= 0 && page <= LAST)
          return next.every((page) => known.has(page)) ? known : new Set([...known, ...next])
        })
      return {
        // The drawer's pan starts at 14 pt, after this one. On the first column a right swipe is left to it.
        ...(index === 0 ? { activeOffsetX: -10, failOffsetX: 8 } : { activeOffsetX: [-10, 10] as [number, number] }),
        failOffsetY: [-12, 12] as [number, number],
        onBegin: () => {
          'worklet'
          scheduleOnRN(showNeighbours)
        },
        onActivate: () => {
          'worklet'
          start.set(position.get())
        },
        onUpdate: (event: { translationX: number }) => {
          'worklet'
          const next = start.get() - event.translationX / width
          const isPast = next < 0 || next > LAST
          const edge = next < 0 ? 0 : LAST
          position.set(isPast ? edge + (next - edge) * 0.3 : next)
        },
        onDeactivate: (event: { velocityX: number }) => {
          'worklet'
          const wanted = Math.round(position.get() - (event.velocityX * 0.18) / width)
          const next = Math.max(index - 1, 0, Math.min(wanted, index + 1, LAST))
          position.set(withTiming(next, { duration: SETTLE_MS }))
          if (next !== index) scheduleOnRN(show, next)
        }
      }
    }, [index, onChange, position, start, width])
  )

  const style = useAnimatedStyle(() => ({ transform: [{ translateX: -position.get() * width }] }))

  return (
    <GestureDetector gesture={pan}>
      <View style={{ flex: 1, overflow: 'hidden' }}>
        <Animated.View style={[{ flex: 1, flexDirection: 'row', width: width * JOB_COLUMNS.length }, style]}>
          {JOB_COLUMNS.map((option, page) => (
            <View
              key={option}
              style={{ width }}
              accessibilityElementsHidden={page !== index}
              importantForAccessibility={page === index ? 'auto' : 'no-hide-descendants'}
            >
              {page === index || seen.has(page) ? renderColumn(option) : null}
            </View>
          ))}
        </Animated.View>
      </View>
    </GestureDetector>
  )
}
