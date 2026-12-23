import { Plural, Trans, useLingui } from '@lingui/react/macro'
import type { ReactNode } from 'react'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { useProviders } from '@/features/models/store'
import { AgentLogo } from '@/features/threads/components/agent-logo'
import { formatCost } from '@/features/threads/tool-runs'
import { useWorkspace } from '@/features/workspace/store'
import { formatDuration } from '@/features/workspace/utils'
import { DAY, formatDate } from '@/lib/dates'
import { formattingLocale } from '@/lib/i18n'
import { useJobDialogs } from '../dialogs'
import { insightOf } from '../insight'
import type { Insight, JobStats } from '../insight'
import { builtInLabel } from '../recipes'
import { useJobs } from '../store'
import type { Job } from '../types'

export const InsightDialog = ({ now }: { now: number }) => {
  const isOpen = useJobDialogs((state) => state.isInsightOpen)
  const setInsightOpen = useJobDialogs((state) => state.setInsightOpen)

  return (
    <Dialog open={isOpen} onOpenChange={setInsightOpen}>
      <DialogContent className='flex max-h-[86vh] flex-col gap-0 p-0 sm:max-w-3xl'>
        <DialogHeader className='shrink-0 border-b border-line px-5 py-3.5'>
          <DialogTitle>
            <Trans>How the jobs went</Trans>
          </DialogTitle>
          <DialogDescription className='text-[12.5px]'>
            <Trans>Jobs you finished in the last 8 weeks and that are still on the board.</Trans>
          </DialogDescription>
        </DialogHeader>
        <Numbers now={now} />
      </DialogContent>
    </Dialog>
  )
}

const Numbers = ({ now }: { now: number }) => {
  const { t, i18n } = useLingui()
  const jobs = useJobs((state) => state.jobs)
  const views = useJobs((state) => state.views)
  const recipes = useJobs((state) => state.recipes)
  const threads = useWorkspace((state) => state.threads)
  const instances = useProviders((state) => state.instances)

  const agentOf = ({ threadId, choice }: Job) =>
    threads.find((thread) => thread.id === threadId)?.choice?.instanceId ?? choice?.instanceId ?? null
  const { total, weeks, byRecipe, byAgent } = insightOf({ jobs, views, agentOf, now })

  if (total.count === 0)
    return (
      <p className='px-5 py-8 text-[13px] text-muted-foreground'>
        <Trans>No job was finished yet. The numbers come once you have merged or finished the first one.</Trans>
      </p>
    )
  const { count, judged, firstTime, medianMs, averageCost } = total
  return (
    <div className='flex min-h-0 flex-col gap-6 overflow-y-auto px-5 py-4 text-[13px]'>
      <dl className='grid grid-cols-2 gap-x-6 gap-y-4 sm:grid-cols-4'>
        <Figure name={<Trans>Finished</Trans>} value={String(count)} />
        <Figure
          name={<Trans>Passed first time</Trans>}
          value={shareLabel(total)}
          hint={judged === 0 ? null : t`${firstTime} of ${judged} checked or reviewed`}
        />
        <Figure
          name={<Trans>From start to Done</Trans>}
          value={medianMs === null ? '—' : formatDuration(medianMs)}
          hint={medianMs === null ? null : t`Half took less`}
        />
        <Figure
          name={<Trans>Cost per job</Trans>}
          value={averageCost === null ? '—' : formatCost(averageCost)}
          hint={averageCost === null ? t`Its agents report no price` : t`On average`}
        />
      </dl>
      <Weeks weeks={weeks} />
      <StatsTable
        name={<Trans>Recipe</Trans>}
        rows={byRecipe.map(({ id, stats }) => {
          const label = builtInLabel(id)
          return {
            id,
            stats,
            name: label ? i18n._(label) : (recipes.find((recipe) => recipe.id === id)?.name ?? t`Deleted recipe`)
          }
        })}
      />
      <StatsTable
        name={<Trans>Agent</Trans>}
        rows={byAgent.map(({ id, stats }) => {
          const instance = instances.find((candidate) => candidate.id === id)
          return {
            id: id ?? '',
            stats,
            name: instance?.displayName ?? t`No longer known`,
            icon: instance ? <AgentLogo agent={instance.kind} icon={instance.icon} className='size-3.5' /> : null
          }
        })}
      />
    </div>
  )
}

const shareLabel = ({ firstTime, judged }: JobStats) =>
  judged === 0
    ? '—'
    : (firstTime / judged).toLocaleString(formattingLocale(), { style: 'percent', maximumFractionDigits: 0 })

const Figure = ({ name, value, hint = null }: { name: ReactNode; value: string; hint?: string | null }) => (
  <div className='flex flex-col gap-0.5'>
    <dt className='text-[12px] text-muted-foreground'>{name}</dt>
    <dd className='flex flex-col gap-0.5'>
      <span className='text-lg leading-6 text-foreground tabular-nums'>{value}</span>
      {hint === null ? null : <span className='text-[12px] text-muted-foreground'>{hint}</span>}
    </dd>
  </div>
)

const Weeks = ({ weeks }: Pick<Insight, 'weeks'>) => {
  const { t } = useLingui()

  const most = Math.max(1, ...weeks.map(({ count }) => count))
  return (
    <section className='flex flex-col gap-2'>
      <h3 className='label'>
        <Trans>Finished per week</Trans>
      </h3>
      <ol aria-label={t`Finished per week`} className='grid grid-cols-8 gap-2'>
        {weeks.map(({ start, count }) => (
          <li key={start} className='flex min-w-0 flex-col gap-1 text-center'>
            <span className='flex h-24 flex-col justify-end gap-1'>
              <span className='text-[12px] text-foreground tabular-nums'>
                <span aria-hidden>{count}</span>
                <span className='sr-only'>
                  <Plural value={count} one='# job' other='# jobs' />
                </span>
              </span>
              <span
                aria-hidden
                className='mx-auto block min-h-px w-full max-w-10 bg-foreground/60'
                style={{ height: `${(count / most) * 72}px` }}
              />
            </span>
            <span className='truncate border-t border-line pt-1 font-mono text-[11px] text-muted-foreground'>
              {formatDate(start, DAY)}
            </span>
          </li>
        ))}
      </ol>
    </section>
  )
}

type StatsRow = { id: string; name: string; stats: JobStats; icon?: ReactNode }

const StatsTable = ({ name, rows }: { name: ReactNode; rows: ReadonlyArray<StatsRow> }) => (
  <table className='w-full table-fixed'>
    <thead>
      <tr className='text-left'>
        <th className='pb-2 label font-normal'>{name}</th>
        <th className='w-[14%] pb-2 text-right label font-normal'>
          <Trans>Finished</Trans>
        </th>
        <th className='w-[22%] pb-2 text-right label font-normal'>
          <Trans>Passed first time</Trans>
        </th>
        <th className='w-[20%] pb-2 text-right label font-normal'>
          <Trans>Time</Trans>
        </th>
        <th className='w-[16%] pb-2 text-right label font-normal'>
          <Trans>Cost per job</Trans>
        </th>
      </tr>
    </thead>
    <tbody>
      {rows.map(({ id, name: label, icon, stats }) => (
        <tr key={id} className='border-t border-line'>
          <th scope='row' className='py-1.5 text-left font-normal'>
            <span className='flex min-w-0 items-center gap-2'>
              {icon}
              <span className='truncate text-foreground'>{label}</span>
            </span>
          </th>
          <td className='py-1.5 text-right font-mono tabular-nums'>{stats.count}</td>
          <td className='py-1.5 text-right font-mono tabular-nums'>{shareLabel(stats)}</td>
          <td className='py-1.5 text-right font-mono tabular-nums'>
            {stats.medianMs === null ? '—' : formatDuration(stats.medianMs)}
          </td>
          <td className='py-1.5 text-right font-mono tabular-nums'>
            {stats.averageCost === null ? '—' : formatCost(stats.averageCost)}
          </td>
        </tr>
      ))}
    </tbody>
  </table>
)
