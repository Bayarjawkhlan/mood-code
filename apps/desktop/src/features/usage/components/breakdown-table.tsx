import { Trans } from '@lingui/react/macro'
import { formatCompact } from '@mood-code/numbers'
import { AgentLogo } from '@/features/threads/components/agent-logo'
import { formattingLocale } from '@/lib/i18n'
import { formatShare } from '../format'
import type { BreakdownRow } from '../types'

type BreakdownTableProps = { rows: Array<BreakdownRow>; whole: number; nameLabel: string }

export const BreakdownTable = ({ rows, whole, nameLabel }: BreakdownTableProps) => {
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
        <tr className='text-left'>
          <th className='pb-2 label font-normal'>{nameLabel}</th>
          <th className='w-24 pb-2 text-right label font-normal'>
            <Trans>Cost</Trans>
          </th>
          <th className='w-[32%] pb-2 pl-4 label font-normal'>
            <Trans>Share</Trans>
          </th>
          <th className='w-20 pb-2 text-right label font-normal'>
            <Trans>Tokens</Trans>
          </th>
          <th className='w-28 pb-2 text-right label font-normal'>
            <Trans>Sessions</Trans>
          </th>
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => {
          const share = row.value === null || whole <= 0 ? 0 : row.value / whole
          return (
            <tr key={row.key} className='border-t border-line'>
              <td className='py-2'>
                <span className='flex min-w-0 items-center gap-2'>
                  {row.provider ? <AgentLogo agent={row.provider} className='size-3.5 shrink-0' /> : null}
                  <span className='truncate font-mono text-foreground'>{row.name}</span>
                </span>
              </td>
              <td className='py-2 text-right font-mono text-foreground tabular-nums'>{row.cost}</td>
              <td className='py-2 pl-4'>
                <span className='flex items-center gap-3'>
                  <span aria-hidden className='h-1 min-w-0 flex-1 overflow-hidden bg-line'>
                    <span className='block h-full bg-foreground/60' style={{ width: `${share * 100}%` }} />
                  </span>
                  <span className='w-12 shrink-0 text-right font-mono text-[12px] text-muted-foreground tabular-nums'>
                    {row.value === null ? '—' : formatShare(row.value, whole, locale)}
                  </span>
                </span>
              </td>
              <td className='py-2 text-right font-mono text-muted-foreground tabular-nums'>
                {formatCompact(row.tokens, locale)}
              </td>
              <td className='py-2 text-right font-mono text-[12px] text-muted-foreground tabular-nums'>
                {row.sessions}
              </td>
            </tr>
          )
        })}
      </tbody>
    </table>
  )
}
