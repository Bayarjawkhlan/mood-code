import { Trans, useLingui } from '@lingui/react/macro'
import { formatCompact } from '@mood-code/numbers'
import { AgentLogo } from '@/features/threads/components/agent-logo'
import { formattingLocale } from '@/lib/i18n'
import { formatShare } from '../format'
import type { BreakdownRow } from '../types'

type BreakdownTableProps = { rows: Array<BreakdownRow>; whole: number; nameLabel: string }

export const BreakdownTable = ({ rows, whole, nameLabel }: BreakdownTableProps) => {
  const { t } = useLingui()

  const locale = formattingLocale()

  if (rows.length === 0) {
    return (
      <p className='py-6 text-center text-xs text-muted-foreground'>
        <Trans>No usage in this range.</Trans>
      </p>
    )
  }
  return (
    <table className='w-full table-fixed text-[13px]'>
      <thead>
        <tr className='text-left text-[11px] text-muted-foreground'>
          <th className='w-8 pb-2 font-normal'>#</th>
          <th className='pb-2 font-normal'>{nameLabel}</th>
          <th className='w-[22%] pb-2 font-normal'>
            <span className='sr-only'>{t`Share bar`}</span>
          </th>
          <th className='w-24 pb-2 text-right font-normal'>
            <Trans>Cost</Trans>
          </th>
          <th className='w-16 pb-2 text-right font-normal'>
            <Trans>Share</Trans>
          </th>
          <th className='w-20 pb-2 text-right font-normal'>
            <Trans>Tokens</Trans>
          </th>
        </tr>
      </thead>
      <tbody>
        {rows.map((row, index) => {
          const share = row.value === null || whole <= 0 ? 0 : row.value / whole
          return (
            <tr key={row.key} className='border-t border-border/60'>
              <td className='py-2 text-muted-foreground tabular-nums'>{index + 1}</td>
              <td className='py-2'>
                <span className='flex min-w-0 items-center gap-2'>
                  {row.provider ? <AgentLogo agent={row.provider} className='size-3.5 shrink-0' /> : null}
                  <span className='truncate text-foreground'>{row.name}</span>
                </span>
              </td>
              <td className='py-2 pr-4'>
                <div className='h-1.5 overflow-hidden rounded-full bg-muted'>
                  <div className='h-full rounded-full bg-foreground/50' style={{ width: `${share * 100}%` }} />
                </div>
              </td>
              <td className='py-2 text-right text-foreground tabular-nums'>{row.cost}</td>
              <td className='py-2 text-right text-muted-foreground tabular-nums'>
                {row.value === null ? '—' : formatShare(row.value, whole, locale)}
              </td>
              <td className='py-2 text-right text-muted-foreground tabular-nums'>
                {formatCompact(row.tokens, locale)}
              </td>
            </tr>
          )
        })}
      </tbody>
    </table>
  )
}
