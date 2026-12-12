import { useCallback, useEffect, useState } from 'react'

import { RefreshControl, ScrollView, View } from 'react-native'

import { useLingui } from '@lingui/react/macro'
import { formatCompact, formatDollars } from '@mood-code/numbers'
import { CAPABILITY_USAGE, type ProviderLimitsView, type UsageRange, type UsageView } from '@mood-code/protocol'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { GroupCard, SectionHeader } from '@/components/grouped'
import { Txt } from '@/components/text'
import { errorMessage, request } from '@/connection/session'
import { Footnote, Notice } from '@/features/settings/rows'
import { SettingsHeader } from '@/features/settings/settings-page'
import { LimitCard } from '@/features/usage/limit-card'
import { Segments } from '@/features/usage/segments'
import { UsageChart } from '@/features/usage/usage-chart'
import { type Measure, shareOf, valueOf } from '@/features/usage/utils'
import { useCapability, useConnection } from '@/stores/connection'
import { RADIUS } from '@/theme/identity'
import { useTheme } from '@/theme/use-theme'

type Tab = 'usage' | 'limits'

// `at` is when the limits were read; countdowns run from it until the next read.
type LimitsRead = { providers: ProviderLimitsView[]; at: number }

type Load<T> = { status: 'loading' } | { status: 'ready'; data: T } | { status: 'failed'; message: string }

const RANGES: readonly { value: UsageRange; label: string }[] = [
  { value: '24h', label: '24h' },
  { value: '7d', label: '7d' },
  { value: '30d', label: '30d' },
  { value: '90d', label: '90d' }
]

export default function UsageScreen() {
  const insets = useSafeAreaInsets()
  const { t } = useLingui()
  const connected = useConnection((state) => state.status.kind === 'connected')
  const supported = useCapability(CAPABILITY_USAGE)
  const [tab, setTab] = useState<Tab>('usage')
  const [range, setRange] = useState<UsageRange>('30d')
  const [measure, setMeasure] = useState<Measure>('cost')
  const [usage, setUsage] = useState<Load<UsageView>>({ status: 'loading' })
  const [limits, setLimits] = useState<Load<LimitsRead>>({ status: 'loading' })
  const [refreshing, setRefreshing] = useState(false)

  const loadUsage = useCallback(
    (next: UsageRange) =>
      request({ type: 'getUsage', range: next })
        .then((result) => setUsage({ status: 'ready', data: result.usage }))
        .catch((error: unknown) => setUsage({ status: 'failed', message: errorMessage(error) })),
    []
  )

  const loadLimits = useCallback(
    () =>
      request({ type: 'getUsageLimits' })
        .then((result) => setLimits({ status: 'ready', data: { providers: result.providers, at: Date.now() } }))
        .catch((error: unknown) => setLimits({ status: 'failed', message: errorMessage(error) })),
    []
  )

  useEffect(() => {
    if (connected && supported) void loadUsage(range)
  }, [connected, supported, range, loadUsage])

  useEffect(() => {
    if (connected && supported && tab === 'limits') void loadLimits()
  }, [connected, supported, tab, loadLimits])

  const refresh = async () => {
    setRefreshing(true)
    await (tab === 'usage' ? loadUsage(range) : loadLimits())
    setRefreshing(false)
  }

  const tabs = [
    { value: 'usage', label: t`Usage` },
    { value: 'limits', label: t`Limits` }
  ] as const
  const notice = (() => {
    if (!connected) return <Notice title={t`Not connected`} message={t`Connect to the desktop to see its usage.`} />
    if (!supported)
      return (
        <Notice
          title={t`Update the desktop`}
          message={t`This desktop’s Mood Code is too old to share its usage. Update it, then come back.`}
        />
      )
    return null
  })()

  return (
    <View style={{ flex: 1 }}>
      <ScrollView
        stickyHeaderIndices={[0]}
        contentContainerStyle={{ paddingBottom: insets.bottom + 32 }}
        refreshControl={
          notice ? undefined : <RefreshControl refreshing={refreshing} onRefresh={() => void refresh()} />
        }
      >
        <SettingsHeader title={t`Usage`} />
        {notice ?? (
          <>
            <View style={{ paddingHorizontal: 17, paddingTop: 8 }}>
              <Segments options={tabs} value={tab} label={t`Usage or limits`} stretch onChange={setTab} />
            </View>
            {tab === 'usage' ? (
              <UsageTab usage={usage} range={range} measure={measure} onRange={setRange} onMeasure={setMeasure} />
            ) : (
              <LimitsTab limits={limits} />
            )}
          </>
        )}
      </ScrollView>
    </View>
  )
}

type UsageTabProps = {
  usage: Load<UsageView>
  range: UsageRange
  measure: Measure
  onRange: (range: UsageRange) => void
  onMeasure: (measure: Measure) => void
}

function UsageTab({ usage, range, measure, onRange, onMeasure }: UsageTabProps) {
  const theme = useTheme()
  const { t, i18n } = useLingui()
  const locale = i18n.locale
  const measures = [
    { value: 'cost', label: t`Cost` },
    { value: 'tokens', label: t`Tokens` }
  ] as const

  const formatValue = (value: number | null) => {
    if (measure === 'tokens') return formatCompact(value ?? 0, locale)
    return value === null ? '—' : formatDollars(value, locale)
  }

  const body = (() => {
    if (usage.status === 'loading')
      return (
        <Txt variant='meta' tone='secondary' style={{ paddingHorizontal: 23, paddingTop: 16 }}>
          {t`Reading the desktop’s usage logs…`}
        </Txt>
      )
    if (usage.status === 'failed') return <Notice title={t`Could not load usage`} message={usage.message} />
    const data = usage.data
    const total = measure === 'cost' ? (data.total.cost ?? null) : data.total.tokens
    const whole = valueOf(data.total, measure)
    const percent = new Intl.NumberFormat(locale, { style: 'percent', maximumFractionDigits: 1 })
    return (
      <>
        <View
          style={{
            marginHorizontal: 17,
            marginTop: 16,
            padding: 16,
            gap: 12,
            borderRadius: RADIUS,
            backgroundColor: theme.surfaceGroup
          }}
        >
          <View style={{ gap: 2 }}>
            <Txt variant='meta' tone='secondary'>
              {measure === 'cost' ? t`Raw token cost` : t`Tokens processed`}
            </Txt>
            <Txt weight='semibold' style={{ fontSize: 36, lineHeight: 42 }}>
              {measure === 'cost' && total !== null ? `${formatValue(total)}*` : formatValue(total)}
            </Txt>
            {measure === 'cost' ? (
              <Txt variant='caption' tone='secondary'>
                {t`* if billed at full API rate`}
              </Txt>
            ) : null}
          </View>
          <UsageChart usage={data} measure={measure} />
        </View>

        <SectionHeader title={t`Providers`} />
        {data.providers.length === 0 ? (
          <Footnote>{t`No usage in this range.`}</Footnote>
        ) : (
          <GroupCard>
            {data.providers.map((provider, index) => {
              const share = shareOf(valueOf(provider, measure), whole)
              const shareText = percent.format(share)
              const tokens = formatCompact(provider.tokens, locale)
              return (
                <View
                  key={provider.agent}
                  style={{
                    padding: 16,
                    gap: 8,
                    borderTopWidth: index > 0 ? 0.5 : 0,
                    borderTopColor: theme.separator
                  }}
                >
                  <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 12 }}>
                    <Txt weight='medium'>{provider.name}</Txt>
                    <Txt>{formatValue(measure === 'cost' ? (provider.cost ?? null) : provider.tokens)}</Txt>
                  </View>
                  <View style={{ height: 4, borderRadius: RADIUS, backgroundColor: theme.rule, overflow: 'hidden' }}>
                    <View style={{ width: `${share * 100}%`, height: '100%', backgroundColor: theme.tint }} />
                  </View>
                  <Txt variant='caption' tone='secondary'>
                    {measure === 'cost'
                      ? t`${shareText} of cost · ${tokens} tokens`
                      : t`${shareText} of tokens · ${tokens} tokens`}
                  </Txt>
                </View>
              )
            })}
          </GroupCard>
        )}
      </>
    )
  })()

  return (
    <>
      <View
        style={{
          flexDirection: 'row',
          flexWrap: 'wrap',
          justifyContent: 'space-between',
          gap: 8,
          paddingHorizontal: 17,
          paddingTop: 12
        }}
      >
        <Segments options={RANGES} value={range} label={t`Range`} onChange={onRange} />
        <Segments options={measures} value={measure} label={t`Measure`} onChange={onMeasure} />
      </View>
      {body}
    </>
  )
}

function LimitsTab({ limits }: { limits: Load<LimitsRead> }) {
  const { t } = useLingui()
  if (limits.status === 'loading')
    return (
      <Txt variant='meta' tone='secondary' style={{ paddingHorizontal: 23, paddingTop: 16 }}>
        {t`Reading limits…`}
      </Txt>
    )
  if (limits.status === 'failed') return <Notice title={t`Could not load limits`} message={limits.message} />
  const { providers, at: now } = limits.data
  if (providers.length === 0)
    return (
      <Notice
        title={t`No limits to show`}
        message={t`Limits show for Claude and Codex accounts that are signed in on the desktop.`}
      />
    )
  return (
    <>
      {providers.map((provider) => {
        const problem = (() => {
          switch (provider.status) {
            case 'fresh':
              return null
            case 'stale':
              return t`Could not refresh; showing the last values read.`
            case 'tokenExpired':
              return t`The saved sign-in has expired; running a prompt with this account renews it.`
            case 'keychainDenied':
              return t`The desktop could not read this account’s sign-in.`
            case 'notSignedIn':
              return t`Not signed in.`
          }
        })()
        return (
          <View key={provider.id}>
            <SectionHeader title={provider.name} />
            {problem ? <Footnote>{problem}</Footnote> : null}
            {provider.windows.map((window) => (
              <LimitCard key={`${window.kind}-${window.label ?? ''}`} window={window} now={now} />
            ))}
          </View>
        )
      })}
    </>
  )
}
