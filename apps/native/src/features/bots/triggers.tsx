import { useState } from 'react'

import { View } from 'react-native'

import { useLingui } from '@lingui/react/macro'
import type { BotTriggerView } from '@mood-code/protocol'
import { withHiddenNamed } from '@mood-code/protocol/hidden'
import { router } from 'expo-router'

import { Icon, type IconName } from '@/components/icon'
import { NativeSwitch } from '@/components/native-controls'
import { setTriggerEnabled } from '@/features/bots/actions'
import { RUN_LABELS } from '@/features/bots/labels'
import { Row, SectionTitle } from '@/features/bots/parts'
import { relativeTime, untilTime } from '@/lib/time'
import { useConnection } from '@/stores/connection'
import { useTheme } from '@/theme/use-theme'

const TRIGGER_ICONS: Record<BotTriggerView['kind'], IconName> = {
  schedule: 'clock',
  github: 'pullRequest',
  linear: 'issue',
  slack: 'bubble'
}

export function TriggerSwitch({ botId, trigger }: { botId: string; trigger: BotTriggerView }) {
  const connected = useConnection((state) => state.status.kind === 'connected')
  // The native switch has moved by the time the question comes up, so it needs a new value to move back on Cancel.
  const [asked, setAsked] = useState<boolean | null>(null)
  const name = withHiddenNamed(trigger.name)

  const change = async (enabled: boolean) => {
    setAsked(enabled)
    await setTriggerEnabled(botId, trigger, enabled)
    setAsked(null)
  }

  return (
    <NativeSwitch
      label={name}
      value={asked ?? trigger.enabled}
      onValueChange={(enabled) => void change(enabled)}
      disabled={!connected || asked !== null}
    />
  )
}

export function useTriggerState(trigger: BotTriggerView, paused: boolean, now: number) {
  const { t } = useLingui()
  const next = trigger.nextRunAt === null ? null : untilTime(t, trigger.nextRunAt, now)
  const lastStatus = trigger.lastRun ? t(RUN_LABELS[trigger.lastRun.status]) : null
  const lastAge = trigger.lastRun ? relativeTime(t, trigger.lastRun.at, now) : null
  return {
    next: !trigger.enabled ? t`Off` : paused ? t`Waits while the bot is paused` : next ? t`Next run in ${next}` : t`On`,
    last: lastStatus && lastAge ? t`Last run: ${lastStatus}, ${lastAge}` : null
  }
}

type RowProps = { botId: string; trigger: BotTriggerView; paused: boolean; now: number }

function TriggerRow({ botId, trigger, paused, now }: RowProps) {
  const theme = useTheme()
  const { t } = useLingui()
  const { next, last } = useTriggerState(trigger, paused, now)
  const failed = trigger.lastRun?.status === 'failed'
  return (
    <View>
      <View style={{ flexDirection: 'row', alignItems: 'center' }}>
        <View style={{ flex: 1 }}>
          <Row
            leading={
              <Icon
                name={TRIGGER_ICONS[trigger.kind]}
                size={16}
                color={trigger.enabled ? theme.text : theme.textSecondary}
              />
            }
            title={trigger.name}
            quiet={!trigger.enabled}
            detail={trigger.when}
            note={last ? `${next} · ${last}` : next}
            noteColor={failed ? theme.danger : undefined}
            separator={false}
            hint={t`Opens the trigger`}
            onPress={() => router.push({ pathname: '/bot/[botId]/trigger', params: { botId, triggerId: trigger.id } })}
          />
        </View>
        <View style={{ minHeight: 44, justifyContent: 'center', paddingRight: 17 }}>
          <TriggerSwitch botId={botId} trigger={trigger} />
        </View>
      </View>
      <View style={{ height: 0.5, backgroundColor: theme.separator, marginLeft: 47 }} />
    </View>
  )
}

type Props = { botId: string; triggers: BotTriggerView[]; paused: boolean; now: number }

export function Triggers({ botId, triggers, paused, now }: Props) {
  const { t } = useLingui()
  if (triggers.length === 0) return null
  return (
    <View>
      <SectionTitle title={t`Triggers`} count={triggers.length} />
      {triggers.map((trigger) => (
        <TriggerRow key={trigger.id} botId={botId} trigger={trigger} paused={paused} now={now} />
      ))}
    </View>
  )
}
