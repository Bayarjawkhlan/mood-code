import { useEffect } from 'react'

import { Pressable, View } from 'react-native'

import type { MessageDescriptor } from '@lingui/core'
import { msg } from '@lingui/core/macro'
import { useLingui } from '@lingui/react/macro'
import { router } from 'expo-router'
import Animated from 'react-native-reanimated'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { BotFace } from '@/components/bot-face'
import { Glass } from '@/components/glass'
import { Icon } from '@/components/icon'
import { StatusRing } from '@/components/status-ring'
import { Txt } from '@/components/text'
import { appear, disappear } from '@/lib/motion'
import { openJob, openThread } from '@/lib/open-thread'
import { type AlertKind, type InAppAlert, dismissAlert, useAlerts } from '@/stores/alerts'
import { useBot } from '@/stores/bots'
import { HAIRLINE, RADIUS } from '@/theme/identity'
import { useTheme } from '@/theme/use-theme'

const VISIBLE_MS = 5000
// A failure carries the desktop's reason, which takes longer to read.
const FAILURE_VISIBLE_MS = 9000
const UNDO_VISIBLE_MS = 8000
// Whoever shows it takes it away when the work ends; this is past the longest a command may take.
const WORKING_VISIBLE_MS = 70_000
const VISIBLE: Record<InAppAlert['kind'], number> = {
  needsInput: VISIBLE_MS,
  finished: VISIBLE_MS,
  failed: VISIBLE_MS,
  usageLimit: VISIBLE_MS,
  jobNeedsYou: VISIBLE_MS,
  success: VISIBLE_MS,
  failure: FAILURE_VISIBLE_MS,
  working: WORKING_VISIBLE_MS
}

const ALERT_TEXTS: Record<AlertKind, MessageDescriptor> = {
  needsInput: msg`Needs your answer`,
  finished: msg`Finished its turn`,
  failed: msg`Its turn failed`,
  usageLimit: msg`Stopped at a usage limit`
}

export function AlertBanner() {
  const theme = useTheme()
  const insets = useSafeAreaInsets()
  const { t } = useLingui()
  const alert = useAlerts((state) => state.alert)
  const chat = alert && 'chat' in alert ? alert.chat : undefined
  const bot = useBot(chat?.botId)

  useEffect(() => {
    if (!alert) return
    const visible = 'undo' in alert && alert.undo ? UNDO_VISIBLE_MS : VISIBLE[alert.kind]
    const timer = setTimeout(() => dismissAlert(alert.id), visible)
    return () => clearTimeout(timer)
  }, [alert])

  if (!alert) return null

  const toast = 'message' in alert ? alert : null
  const threadId = 'threadId' in alert ? alert.threadId : null
  const jobId = alert.kind === 'jobNeedsYou' ? alert.jobId : null
  const pullRequest = toast?.pullRequest
  const undo = toast?.undo

  const open = () => {
    dismissAlert(alert.id)
    if (threadId !== null) {
      openThread(threadId)
    } else if (jobId !== null) {
      openJob(jobId)
    } else if (pullRequest) {
      router.push({ pathname: '/pull', params: { repo: pullRequest.repo, number: String(pullRequest.number) } })
    }
  }

  const needsYou = alert.kind === 'needsInput' || alert.kind === 'jobNeedsYou'
  const failed = alert.kind === 'failure' || alert.kind === 'failed'
  const limited = alert.kind === 'usageLimit'
  const icon = needsYou ? 'approval' : failed ? 'warning' : limited ? 'limit' : 'checkCircle'
  const tone = needsYou || limited ? theme.warning : failed ? theme.danger : theme.success
  const change = 'threadId' in alert ? t(ALERT_TEXTS[alert.kind]) : ''
  const chatName = bot && !chat?.isHome ? alert.title : ''
  const threadText = chatName ? `${change} · ${chatName}` : change
  const detail =
    alert.kind === 'jobNeedsYou' ? (alert.reason ?? t`This job needs you`) : toast ? toast.message : threadText
  const hint =
    jobId !== null
      ? t`Opens the job`
      : !toast
        ? t`Opens the thread`
        : pullRequest
          ? t`Opens the pull request`
          : t`Dismisses the message`

  return (
    <Animated.View
      key={alert.id}
      entering={appear}
      exiting={disappear}
      style={{ position: 'absolute', top: insets.top + 6, left: 12, right: 12 }}
    >
      <Glass interactive style={{ borderRadius: RADIUS, flexDirection: 'row', alignItems: 'center' }}>
        <Pressable
          onPress={open}
          accessibilityRole='button'
          accessibilityLabel={`${bot?.name ?? alert.title}, ${detail}`}
          accessibilityHint={hint}
          style={({ pressed }) => ({ flex: 1, opacity: pressed ? 0.7 : 1 })}
        >
          <View
            style={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingVertical: 12 }}
          >
            {alert.kind === 'working' ? (
              <StatusRing state='working' decorative />
            ) : bot ? (
              <BotFace face={bot.face} size={28} />
            ) : (
              <Icon name={icon} size={20} color={tone} />
            )}
            <View style={{ flex: 1 }}>
              <Txt variant='meta' weight='semibold' numberOfLines={1}>
                {bot?.name ?? alert.title}
              </Txt>
              <Txt variant='caption' tone='secondary' numberOfLines={alert.kind === 'failure' ? 4 : 2}>
                {detail}
              </Txt>
            </View>
          </View>
        </Pressable>
        {undo ? (
          <Pressable
            onPress={() => {
              dismissAlert(alert.id)
              undo()
            }}
            accessibilityRole='button'
            style={({ pressed }) => ({
              minHeight: 44,
              marginRight: 8,
              paddingHorizontal: 14,
              justifyContent: 'center',
              borderRadius: RADIUS,
              borderWidth: HAIRLINE,
              borderColor: theme.line2,
              opacity: pressed ? 0.6 : 1
            })}
          >
            <Txt variant='meta' weight='medium' maxFontSizeMultiplier={1.4}>
              {t`Undo`}
            </Txt>
          </Pressable>
        ) : null}
      </Glass>
    </Animated.View>
  )
}
