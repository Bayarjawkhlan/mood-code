import { View, useWindowDimensions } from 'react-native'

import { useLingui } from '@lingui/react/macro'
import type { JobDetail } from '@mood-code/protocol'
import { withHiddenNamed } from '@mood-code/protocol/hidden'

import { Button } from '@/components/button'
import { StatusRing } from '@/components/status-ring'
import { Txt } from '@/components/text'
import { Markdown } from '@/features/chat/markdown'
import { allowCheck, answerPlan, openJobPart, runJobAction } from '@/features/jobs/actions'
import { screenActions } from '@/features/jobs/answers'
import { JobAsked } from '@/features/jobs/asked'
import { CheckInputs } from '@/features/jobs/check-inputs'
import { ACTION_LABELS, jobRing } from '@/features/jobs/labels'
import { StageList } from '@/features/jobs/stages'
import { useBusy } from '@/lib/use-busy'
import { useConnection } from '@/stores/connection'
import { HAIRLINE, RADIUS } from '@/theme/identity'
import { useTheme } from '@/theme/use-theme'

function Plan({ detail }: { detail: JobDetail }) {
  const theme = useTheme()
  const { t } = useLingui()
  const connected = useConnection((state) => state.status.kind === 'connected')
  const [busy, run] = useBusy()
  const { card, plan } = detail
  if (!plan || !card.actions.includes('answerPlan')) return null
  return (
    <View style={{ gap: 12 }}>
      <View
        style={{
          padding: 14,
          borderRadius: RADIUS,
          borderWidth: HAIRLINE,
          borderColor: theme.line2,
          backgroundColor: theme.background
        }}
      >
        <Markdown text={withHiddenNamed(plan.text)} />
      </View>
      <View style={{ gap: 8 }}>
        <Button
          label={t`Go ahead with the plan`}
          kind='primary'
          fill
          disabled={!connected || busy}
          onPress={() => run(() => answerPlan(card.id, plan.at, null))}
        />
        <Button
          label={t`Ask for another plan…`}
          fill
          disabled={!connected || busy}
          onPress={() => openJobPart(card.id, 'ask', { plan: String(plan.at) })}
        />
      </View>
    </View>
  )
}

function CheckAsks({ detail }: { detail: JobDetail }) {
  const { t } = useLingui()
  const connected = useConnection((state) => state.status.kind === 'connected')
  const [busy, run] = useBusy()
  const { card, check } = detail
  if (!check?.asksFor || !card.actions.includes('allowCheck')) return null
  return (
    <View style={{ gap: 12 }}>
      {check.command ? (
        <Txt variant='codeSmall' mono selectable showsHidden>
          {check.command}
        </Txt>
      ) : null}
      <CheckInputs inputs={check.inputs} />
      <Button
        label={t`Run the check…`}
        kind='primary'
        fill
        disabled={!connected || busy}
        onPress={() => run(() => allowCheck(detail))}
      />
    </View>
  )
}

// What the job needs, or where it stands, with what can be done about it.
export function Attention({ detail }: { detail: JobDetail }) {
  const theme = useTheme()
  const { t } = useLingui()
  const { fontScale } = useWindowDimensions()
  const connected = useConnection((state) => state.status.kind === 'connected')
  const { card, reasonText, askedBy, textBy } = detail
  const { reason, note, main, group, stages } = card
  const text = reasonText ?? reason?.text ?? note ?? (group === 'toReview' ? t`Ready to look at` : null)
  const actions = screenActions(card)
  const isAsking = group === 'needsYou' || group === 'toReview'
  const tags = card.tags.filter(({ kind }) => kind === 'notAlone' || kind === 'onBase' || kind === 'mayAsk')
  return (
    <View
      style={{
        marginHorizontal: 16,
        padding: 15,
        gap: 14,
        borderRadius: RADIUS,
        borderWidth: HAIRLINE,
        borderColor: group === 'needsYou' ? theme.warn : theme.line,
        backgroundColor: theme.surfaceGroup
      }}
    >
      <JobAsked askedBy={askedBy} textBy={textBy} />
      {text ? (
        <View style={{ flexDirection: 'row', gap: 10 }}>
          <View style={{ paddingTop: 12 * fontScale - 8 }}>
            <StatusRing state={jobRing(card)} size={16} decorative />
          </View>
          <Txt
            weight={isAsking ? 'medium' : 'regular'}
            color={reason?.warn ? theme.warn : theme.text}
            selectable
            showsHidden
            style={{ flex: 1 }}
          >
            {text}
          </Txt>
        </View>
      ) : null}
      {tags.map(({ kind, text: tag, warn }) => (
        <Txt key={kind} variant='small' color={warn ? theme.warn : theme.textSecondary}>
          {tag}
        </Txt>
      ))}
      {group === 'finished' ? null : <StageList stages={stages} />}
      <Plan detail={detail} />
      <CheckAsks detail={detail} />
      {actions.length > 0 ? (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          {actions.map((action, index) => (
            <View key={action} style={{ flexGrow: 1, width: index === 0 && action === main?.action ? '100%' : 'auto' }}>
              <Button
                label={action === main?.action ? main.label : t(ACTION_LABELS[action])}
                kind={index === 0 && action === main?.action ? 'primary' : 'secondary'}
                fill
                disabled={!connected}
                onPress={() => runJobAction(card, action)}
              />
            </View>
          ))}
        </View>
      ) : null}
    </View>
  )
}
