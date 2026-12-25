import { View } from 'react-native'

import { useLingui } from '@lingui/react/macro'
import type { BotHomeView } from '@mood-code/protocol'

import { Icon } from '@/components/icon'
import { CHANNEL_LABELS, RUN_LABELS, sourceLabel } from '@/features/bots/labels'
import { Age, Row, SectionTitle } from '@/features/bots/parts'
import { openThread } from '@/lib/open-thread'
import { relativeTime } from '@/lib/time'
import { useTheme } from '@/theme/use-theme'

const TROUBLE = new Set(['signedOut', 'rateLimited', 'error'])

type Props = Pick<BotHomeView, 'channels' | 'lastLook' | 'looksEveryHours'> & { now: number }

export function Channels({ channels, lastLook, looksEveryHours, now }: Props) {
  const theme = useTheme()
  const { t } = useLingui()
  const open = channels.filter((channel) => channel.state !== 'off')
  if (open.length === 0 && lastLook === null && looksEveryHours === null) return null
  const every = looksEveryHours === null ? null : t`Every ${looksEveryHours} h`
  const lookThread = lastLook?.threadId ?? null
  const lookText = lastLook ? `${t(RUN_LABELS[lastLook.status])} · ${lastLook.outcome}` : t`Has not looked around yet`
  return (
    <View>
      <SectionTitle title={t`Channels and last look`} />
      {open.map((channel) => (
        <Row
          key={channel.source}
          leading={<Icon name='bubble' size={16} color={theme.text} />}
          title={`${sourceLabel(t, channel.source)} · ${t(CHANNEL_LABELS[channel.state])}`}
          detail={channel.message ?? channel.repos.join(', ')}
          detailColor={TROUBLE.has(channel.state) ? theme.warning : undefined}
        />
      ))}
      {lastLook === null && looksEveryHours === null ? null : (
        <Row
          leading={<Icon name='eye' size={16} color={theme.text} />}
          title={every ? `${t`Look around`} · ${every}` : t`Look around`}
          detail={lookText}
          detailColor={lastLook?.status === 'failed' ? theme.danger : undefined}
          trailing={lastLook ? <Age>{relativeTime(t, lastLook.at, now)}</Age> : undefined}
          hint={lookThread ? t`Opens what it read` : undefined}
          onPress={lookThread ? () => openThread(lookThread) : undefined}
        />
      )}
    </View>
  )
}
