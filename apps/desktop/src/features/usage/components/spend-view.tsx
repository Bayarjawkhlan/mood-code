import { plural } from '@lingui/core/macro'
import { Trans, useLingui } from '@lingui/react/macro'
import { formatCompact, formatCompactDollars, formatDollars } from '@mood-code/numbers'
import { PROVIDER_ACCENTS } from '@/features/models/constants'
import { providerLabel } from '@/features/models/utils'
import { AgentLogo } from '@/features/threads/components/agent-logo'
import { CLOCK, DAY, WEEKDAY_DAY, formatClock, formatDate, useDateFormat } from '@/lib/dates'
import { formattingLocale, useTranslate } from '@/lib/i18n'
import type { UsageDashboard, UsageTotals } from '@/lib/ipc'
import { BREAKDOWNS, TOKEN_KINDS } from '../constants'
import { formatShare, knownCost, processedTokens } from '../format'
import { useUsageDashboard } from '../store'
import type { BreakdownRow, TokenKind } from '../types'
import { AreaChart } from './area-chart'
import { BreakdownTable } from './breakdown-table'
import { Segmented } from './segmented'
import { TypeBar } from './type-bar'

type SpendViewProps = { dashboard: UsageDashboard; mode: 'cost' | 'tokens' }

type CardProps = { title: string; action?: React.ReactNode; children: React.ReactNode }

const Card = ({ title, action, children }: CardProps) => (
  <section className='flex flex-col gap-4 rounded-lg border bg-card p-5'>
    <header className='flex min-h-7 items-center justify-between gap-3'>
      <h2 className='text-[13px] font-medium text-foreground'>{title}</h2>
      {action}
    </header>
    {children}
  </section>
)

const byMeasure = (a: number | null, b: number | null) => (b ?? -1) - (a ?? -1)

export const SpendView = ({ dashboard, mode }: SpendViewProps) => {
  const { t } = useLingui()
  const translate = useTranslate()
  useDateFormat()
  const provider = useUsageDashboard((state) => state.provider)
  const breakdown = useUsageDashboard((state) => state.breakdown)
  const setBreakdown = useUsageDashboard((state) => state.setBreakdown)

  const locale = formattingLocale()
  const isCost = mode === 'cost'
  const { total, hourly } = dashboard
  const measure = (totals: UsageTotals) => (isCost ? knownCost(totals) : processedTokens(totals.tokens))
  const showCost = (totals: UsageTotals) => {
    const cost = knownCost(totals)
    return cost === null ? '—' : formatDollars(cost, locale)
  }
  const showTokens = (value: number) => formatCompact(value, locale)
  const sessionsText = (count: number) => plural(count, { one: '# session', other: '# sessions' })
  const whole = measure(total) ?? 0
  const showShare = (value: number | null) => (value === null ? '—' : formatShare(value, whole, locale))
  const kindValue = (kind: TokenKind) => (isCost ? total.cost[kind] : total.tokens[kind])
  const unpriced = showTokens(total.unpriced)
  const sessions = sessionsText(total.sessions)

  const chartTitle = isCost ? (hourly ? t`Hourly cost` : t`Daily cost`) : hourly ? t`Hourly tokens` : t`Daily tokens`
  const points = dashboard.series.map((bucket) => ({ start: bucket.start, value: measure(bucket) ?? 0 }))

  const rows: Array<BreakdownRow> =
    breakdown === 'model'
      ? dashboard.models
          .map((row) => ({
            key: `${row.provider}:${row.model}`,
            name: row.model || t`Unknown model`,
            provider: row.provider,
            value: measure(row),
            cost: showCost(row),
            tokens: processedTokens(row.tokens)
          }))
          .sort((a, b) => byMeasure(a.value, b.value) || b.tokens - a.tokens)
      : dashboard.days
          .filter((day) => processedTokens(day.tokens) > 0)
          .reverse()
          .map((day) => ({
            key: String(day.start),
            name: formatDate(day.start, WEEKDAY_DAY),
            provider: null,
            value: measure(day),
            cost: showCost(day),
            tokens: processedTokens(day.tokens)
          }))

  const totals = [
    { label: t`Processed tokens`, value: showTokens(processedTokens(total.tokens)) },
    { label: t`Cached input`, value: showTokens(total.tokens.cacheRead) },
    { label: t`Uncached input`, value: showTokens(total.tokens.input + total.tokens.cacheWrite) },
    { label: t`Output`, value: showTokens(total.tokens.output) },
    ...(isCost ? [{ label: t`Cache savings`, value: formatDollars(total.cost.savings, locale) }] : [])
  ]

  return (
    <div className='flex flex-col gap-6'>
      <section className='flex flex-col gap-1'>
        <p className='text-xs text-muted-foreground'>{isCost ? t`Total cost` : t`Processed tokens`}</p>
        <p className='text-4xl font-semibold tracking-tight text-foreground tabular-nums'>
          {isCost ? showCost(total) : showTokens(processedTokens(total.tokens))}
        </p>
        <p className='text-xs text-muted-foreground'>{isCost ? t`${sessions} · API estimate` : sessions}</p>
        {isCost && total.unpriced > 0 ? (
          <p className='text-xs text-muted-foreground'>
            <Trans>{unpriced} tokens are from models with no price and are left out of the cost.</Trans>
          </p>
        ) : null}
      </section>

      {dashboard.byProvider.length > 0 ? (
        <ul className='flex flex-col divide-y rounded-lg border bg-card text-[13px]'>
          {dashboard.byProvider.map((row) => (
            <li
              key={row.provider}
              className='grid grid-cols-[minmax(0,1fr)_7rem_4rem_5rem_6rem] items-center gap-3 px-4 py-2.5'
            >
              <span className='flex min-w-0 items-center gap-2'>
                <AgentLogo agent={row.provider} className='size-3.5 shrink-0' />
                <span className='truncate text-foreground'>{providerLabel(row.provider)}</span>
              </span>
              <span className='text-right text-muted-foreground tabular-nums'>{sessionsText(row.sessions)}</span>
              <span className='text-right text-muted-foreground tabular-nums'>{showShare(measure(row))}</span>
              <span className='text-right text-muted-foreground tabular-nums'>
                {showTokens(processedTokens(row.tokens))}
              </span>
              <span className='text-right text-foreground tabular-nums'>{showCost(row)}</span>
            </li>
          ))}
        </ul>
      ) : null}

      <Card title={chartTitle}>
        <AreaChart
          label={chartTitle}
          points={points}
          color={provider ? PROVIDER_ACCENTS[provider] : 'var(--chart-1)'}
          formatValue={(value) => (isCost ? formatDollars(value, locale) : showTokens(value))}
          formatAxis={(value) => (isCost ? formatCompactDollars(value, locale) : showTokens(value))}
          formatTick={(start) => (hourly ? formatClock(start) : formatDate(start, DAY))}
          formatPoint={(start) => (hourly ? formatDate(start, { ...DAY, ...CLOCK }) : formatDate(start, WEEKDAY_DAY))}
        />
      </Card>

      <div className='grid gap-6 md:grid-cols-2'>
        <Card title={t`Totals`}>
          <dl className='grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 gap-y-2 text-[13px]'>
            {totals.map((row) => (
              <div key={row.label} className='contents'>
                <dt className='text-muted-foreground'>{row.label}</dt>
                <dd className='text-right text-foreground tabular-nums'>{row.value}</dd>
              </div>
            ))}
          </dl>
        </Card>
        <Card title={isCost ? t`Cost by type` : t`Tokens by type`}>
          <TypeBar
            label={isCost ? t`Cost by type` : t`Tokens by type`}
            parts={TOKEN_KINDS.map((kind) => ({
              id: kind.id,
              label: translate(kind.label),
              color: kind.color,
              value: kindValue(kind.id)
            }))}
            format={(value) => (isCost ? formatDollars(value, locale) : showTokens(value))}
          />
        </Card>
      </div>

      <Card
        title={t`Breakdown`}
        action={<Segmented label={t`Break down by`} value={breakdown} options={BREAKDOWNS} onChange={setBreakdown} />}
      >
        <BreakdownTable rows={rows} whole={whole} nameLabel={breakdown === 'model' ? t`Model` : t`Day`} />
      </Card>
    </div>
  )
}
