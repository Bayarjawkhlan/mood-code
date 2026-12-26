import { Pressable, View } from 'react-native'

import { useLingui } from '@lingui/react/macro'
import { type AutomationProposalRef, CAPABILITY_AUTOMATIONS } from '@mood-code/protocol'
import { router } from 'expo-router'

import { Icon } from '@/components/icon'
import { Txt } from '@/components/text'
import { PROPOSAL_STATES } from '@/features/automations/labels'
import { useCapability } from '@/stores/connection'
import { HAIRLINE, RADIUS } from '@/theme/identity'
import { useTheme } from '@/theme/use-theme'

type Props = { threadId: string; proposal: AutomationProposalRef; text: string }

export function ProposalCard({ threadId, proposal, text }: Props) {
  const theme = useTheme()
  const { t } = useLingui()
  const canOpen = useCapability(CAPABILITY_AUTOMATIONS)
  const { id: proposalId, status } = proposal
  const isAsking = status === 'asking'
  return (
    <Pressable
      onPress={() => router.push({ pathname: '/thread/[threadId]/proposal', params: { threadId, proposalId } })}
      disabled={!canOpen}
      accessibilityRole='button'
      accessibilityHint={canOpen ? t`Opens the whole proposal` : undefined}
      style={({ pressed }) => ({
        flexDirection: 'row',
        alignItems: 'center',
        gap: 12,
        paddingHorizontal: 14,
        paddingVertical: 12,
        borderRadius: RADIUS,
        borderWidth: HAIRLINE,
        borderColor: isAsking ? theme.warning : theme.line,
        backgroundColor: pressed ? theme.selected : theme.surfaceGroup
      })}
    >
      <Icon name='clock' size={17} color={theme.text} />
      <View style={{ flex: 1, gap: 3 }}>
        <Txt variant='meta' weight='medium' showsHidden>
          {text}
        </Txt>
        <Txt variant='caption' color={isAsking ? theme.warning : theme.textSecondary}>
          {isAsking && canOpen ? t`Read it and answer` : t(PROPOSAL_STATES[status])}
        </Txt>
      </View>
      {canOpen ? <Icon name='chevronRight' size={13} color={theme.chevron} weight='semibold' /> : null}
    </Pressable>
  )
}
