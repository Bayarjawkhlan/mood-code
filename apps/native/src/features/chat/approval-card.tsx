import { useState } from 'react'

import { Alert, Pressable, ScrollView, View } from 'react-native'

import type { MessageDescriptor } from '@lingui/core'
import { msg } from '@lingui/core/macro'
import { useLingui } from '@lingui/react/macro'
import type { ApprovalDecision, ApprovalKind, ApprovalView } from '@mood-code/protocol'

import { Icon } from '@/components/icon'
import { Txt } from '@/components/text'
import { errorMessage, request } from '@/connection/session'
import { useTheme } from '@/theme/use-theme'

const TITLES: Record<ApprovalKind, MessageDescriptor> = {
  command: msg`Run a command?`,
  fileChange: msg`Change files?`,
  tool: msg`Use a tool?`
}

function DecisionButton({
  label,
  kind,
  disabled,
  onPress
}: {
  label: string
  kind: 'primary' | 'secondary' | 'destructive'
  disabled: boolean
  onPress: () => void
}) {
  const theme = useTheme()
  const background = kind === 'primary' ? theme.tint : kind === 'destructive' ? theme.dangerSurface : theme.background
  const color = kind === 'primary' ? theme.onTint : kind === 'destructive' ? theme.danger : theme.text
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole='button'
      style={({ pressed }) => ({
        flexGrow: 1,
        height: 42,
        paddingHorizontal: 14,
        borderRadius: 21,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: background,
        opacity: disabled ? 0.5 : pressed ? 0.75 : 1
      })}
    >
      <Txt variant='meta' weight='semibold' color={color}>
        {label}
      </Txt>
    </Pressable>
  )
}

export function ApprovalCard({ threadId, approval }: { threadId: string; approval: ApprovalView }) {
  const theme = useTheme()
  const { t } = useLingui()
  const [sending, setSending] = useState(false)

  const answer = async (decision: ApprovalDecision) => {
    setSending(true)
    try {
      await request({ type: 'answerApproval', threadId, requestId: approval.requestId, decision })
    } catch (error) {
      setSending(false)
      Alert.alert(t`The answer was not sent`, errorMessage(error))
    }
  }

  return (
    <View
      style={{
        backgroundColor: theme.warningSurface,
        borderRadius: 22,
        borderCurve: 'continuous',
        padding: 16,
        gap: 10
      }}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <Icon name='hand' size={17} color={theme.warning} />
        <Txt weight='semibold' style={{ flex: 1 }}>
          {t(TITLES[approval.kind])}
        </Txt>
        <Txt variant='caption' tone='secondary'>
          {approval.tool}
        </Txt>
      </View>
      <View style={{ backgroundColor: theme.surfaceCode, borderRadius: 10, borderCurve: 'continuous', maxHeight: 180 }}>
        <ScrollView nestedScrollEnabled contentContainerStyle={{ padding: 10 }}>
          <Txt variant='codeSmall' mono selectable color={theme.syntax.text}>
            {approval.detail}
          </Txt>
        </ScrollView>
      </View>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        <DecisionButton label={t`Allow once`} kind='primary' disabled={sending} onPress={() => void answer('once')} />
        <DecisionButton
          label={t`Allow for this thread`}
          kind='secondary'
          disabled={sending}
          onPress={() => void answer('thread')}
        />
        <DecisionButton label={t`Deny`} kind='destructive' disabled={sending} onPress={() => void answer('deny')} />
      </View>
    </View>
  )
}
