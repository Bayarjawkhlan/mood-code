import { type ReactNode, useState } from 'react'

import { View } from 'react-native'

import type { MessageDescriptor } from '@lingui/core'
import { msg } from '@lingui/core/macro'
import { useLingui } from '@lingui/react/macro'
import type { ApprovalDecision, ApprovalKind, ApprovalView } from '@mood-code/protocol'

import { Button } from '@/components/button'
import { Icon } from '@/components/icon'
import { Txt } from '@/components/text'
import { request } from '@/connection/session'
import { loadDetail } from '@/connection/sync'
import { MonoBox } from '@/features/jobs/mono-box'
import { tellFailure } from '@/features/looks/tell-failure'
import { RADIUS } from '@/theme/identity'
import { useTheme } from '@/theme/use-theme'

const DETAIL_LINES = 10

const TITLES: Record<ApprovalKind, MessageDescriptor> = {
  command: msg`Run a command?`,
  fileChange: msg`Change files?`,
  tool: msg`Use a tool?`
}

type Props = {
  threadId: string
  approval: ApprovalView
  // False in a bot's chat, where it would last into turns other people ask for.
  canAllowThread?: boolean
  asked?: ReactNode
}

export function ApprovalCard({ threadId, approval, canAllowThread = true, asked }: Props) {
  const theme = useTheme()
  const { t } = useLingui()
  const [sending, setSending] = useState(false)

  const answer = async (decision: ApprovalDecision) => {
    setSending(true)
    try {
      await request({ type: 'answerApproval', threadId, requestId: approval.requestId, decision })
    } catch (error) {
      setSending(false)
      await tellFailure(t`The answer was not sent`, error, () => loadDetail(threadId))
    }
  }

  return (
    <View
      style={{
        backgroundColor: theme.warningSurface,
        borderRadius: RADIUS,
        padding: 16,
        gap: 10
      }}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <Icon name='hand' size={17} color={theme.warning} />
        <Txt weight='semibold' style={{ flex: 1 }}>
          {t(TITLES[approval.kind])}
        </Txt>
        <Txt variant='caption' tone='secondary' showsHidden>
          {approval.tool}
        </Txt>
      </View>
      {asked}
      <MonoBox text={approval.detail} lines={DETAIL_LINES} keeps='start' />
      {approval.truncated ? (
        <Txt variant='caption' color={theme.warning}>
          {t`The text is cut short here. The rest can only be read on the computer.`}
        </Txt>
      ) : null}
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        <Button label={t`Allow once`} kind='primary' fill disabled={sending} onPress={() => void answer('once')} />
        {canAllowThread ? (
          <Button
            label={t`Allow for this thread`}
            kind='secondary'
            fill
            disabled={sending}
            onPress={() => void answer('thread')}
          />
        ) : null}
        <Button label={t`Deny`} kind='destructive' fill disabled={sending} onPress={() => void answer('deny')} />
      </View>
    </View>
  )
}
