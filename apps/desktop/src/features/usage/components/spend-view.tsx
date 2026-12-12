import { plural } from '@lingui/core/macro'
import { Trans, useLingui } from '@lingui/react/macro'
import { formatCompact, formatCompactDollars, formatDollars } from '@mood-code/numbers'
import { Segmented } from '@/components/segmented'
import { PROVIDER_ACCENTS } from '@/features/models/constants'
import { providerLabel } from '@/features/models/utils'
import { AgentLogo } from '@/features/threads/components/agent-logo'
import { CLOCK, DAY, WEEKDAY_DAY, formatClock, formatDate, useDateFormat } from '@/lib/dates'
import { formattingLocale, useTranslate } from '@/lib/i18n'
import type { UsageDashboard, UsageTotals } from '@/lib/ipc'
import { cn } from '@/lib/utils'
import { BREAKDOWNS, TOKEN_KINDS } from '../constants'
import { formatShare, knownCost, processedTokens } from '../format'
import { useUsageDashboard } from '../store'
import type { BreakdownRow, TokenKind } from '../types'
import { AreaChart } from './area-chart'
import { BreakdownTable } from './breakdown-table'
import { TypeBar } from './type-bar'

type SpendViewProps = { dashboard: UsageDashboard; mode: 'cost' | 'tokens' }

type CardProps = { title: string; action?: React.ReactNode; children: React.ReactNode }

const Card = ({ title, action, children }: CardProps) => (
  <section className='flex min-w-0 flex-col gap-4 rounded-[3px] border border-line bg-panel p-5'>
    <header className='flex min-h-7 items-center justify-between gap-3'>
      <h2 className='label'>{title}</h2>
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

  const formatMeasure = (value: number) => (isCost ? formatDollars(value, locale) : showTokens(value))
  const pricedDays = dashboard.days.filter((day) => processedTokens(day.tokens) > 0)
  const perDay = hourly || dashboard.days.length === 0 ? null : formatMeasure(whole / dashboard.days.length)
  const busiestDay = pricedDays.reduce<(typeof pricedDays)[number] | null>(
    (best, day) => (best === null || (measure(day) ?? 0) > (measure(best) ?? 0) ? day : best),
    null
  )
  const busiest =
    hourly || busiestDay === null
      ? null
      : { value: formatMeasure(measure(busiestDay) ?? 0), date: formatDate(busiestDay.start, DAY) }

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
            tokens: processedTokens(row.tokens),
            sessions: sessionsText(row.sessions)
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
            tokens: processedTokens(day.tokens),
            sessions: sessionsText(day.sessions)
          }))

  const totals = [
    { label: t`Processed tokens`, value: showTokens(processedTokens(total.tokens)), isGain: false },
    { label: t`Cached input`, value: showTokens(total.tokens.cacheRead), isGain: false },
    { label: t`Uncached input`, value: showTokens(total.tokens.input + total.tokens.cacheWrite), isGain: false },
    { label: t`Output`, value: showTokens(total.tokens.output), isGain: false },
    ...(isCost ? [{ label: t`Cache savings`, value: formatDollars(total.cost.savings, locale), isGain: true }] : [])
  ]

  return (
    <div className='flex flex-col gap-6'>
      <section className='flex flex-wrap items-end gap-x-10 gap-y-4'>
        <div className='flex flex-col gap-1'>
          <p className='text-xs text-muted-foreground'>{isCost ? t`Total cost` : t`Processed tokens`}</p>
          <p className='font-mono text-4xl font-semibold tracking-tight text-foreground tabular-nums'>
            {isCost ? showCost(total) : showTokens(processedTokens(total.tokens))}
          </p>
          <p className='text-xs text-muted-foreground'>{isCost ? t`${sessions} · API estimate` : sessions}</p>
        </div>
        {perDay === null ? null : (
          <div className='flex flex-col gap-1 pb-5'>
            <p className='text-xs text-muted-foreground'>
              <Trans>Per day</Trans>
            </p>
            <p className='font-mono text-xl text-foreground tabular-nums'>{perDay}</p>
          </div>
        )}
        {busiest === null ? null : (
          <div className='flex flex-col gap-1 pb-5'>
            <p className='text-xs text-muted-foreground'>
              <Trans>Busiest day</Trans>
            </p>
            <p className='flex items-baseline gap-2 font-mono text-xl text-foreground tabular-nums'>
              {busiest.value}
              <span className='text-xs text-muted-foreground'>{busiest.date}</span>
            </p>
          </div>
        )}
        {isCost && total.unpriced > 0 ? (
          <p className='ml-auto max-w-md rounded-[3px] border border-warn/40 px-3 py-2 text-xs text-warn'>
            <Trans>{unpriced} tokens are from models with no price and are left out of the cost.</Trans>
          </p>
        ) : null}
      </section>

      {dashboard.byProvider.length > 0 ? (
        <ul className='flex flex-col divide-y rounded-[3px] border bg-panel text-[13px]'>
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

      <div className='grid gap-6 xl:grid-cols-[minmax(0,1fr)_minmax(17rem,24rem)]'>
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

        <Card title={t`Totals`}>
          <dl className='flex flex-col divide-y divide-line text-[13px]'>
            {totals.map((row) => (
              <div key={row.label} className='flex items-center justify-between gap-4 py-2.5 first:pt-0'>
                <dt className='text-muted-foreground'>{row.label}</dt>
                <dd className={cn('text-right font-mono text-foreground tabular-nums', row.isGain && 'text-ok')}>
                  {row.value}
                </dd>
              </div>
            ))}
          </dl>
        </Card>
      </div>

      <div className='grid items-start gap-6 xl:grid-cols-[minmax(0,1fr)_minmax(17rem,24rem)]'>
        <Card
          title={t`Breakdown`}
          action={<Segmented label={t`Break down by`} value={breakdown} options={BREAKDOWNS} onChange={setBreakdown} />}
        >
          <BreakdownTable rows={rows} whole={whole} nameLabel={breakdown === 'model' ? t`Model` : t`Day`} />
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
    </div>
  )
}
