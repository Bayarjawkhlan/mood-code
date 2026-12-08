import { AgentLogo } from '@/components/agent-logo'
import { Pointer } from '@/components/app-window'

const WEEK = [38, 62, 45, 80, 54, 28, 70]
const MONTH = [
  22, 30, 18, 44, 52, 38, 20, 26, 48, 60, 41, 35, 58, 66, 30, 24, 50, 72, 64, 40, 36, 55, 78, 62, 44, 32, 58, 84, 70, 52
]

const Bars = ({ values, tone }: { values: Array<number>; tone: string }) => (
  <div className='flex h-40 items-end gap-[3px]'>
    {values.map((value, index) => (
      <span key={index} className={`flex-1 rounded-t-sm ${tone}`} style={{ height: `${value}%` }} />
    ))}
  </div>
)

const RANGES = ['24 hours', '7 days', '30 days', '90 days']

const RangeChip = ({ label, active = false, className }: { label: string; active?: boolean; className?: string }) => (
  <span
    className={`rounded-md px-2.5 py-1 ${active ? 'bg-orange font-medium text-black' : 'text-muted-foreground'} ${className ?? ''}`}
  >
    {label}
  </span>
)

export const UsageDemo = () => (
  <div className='flex h-full flex-col gap-4 p-4 sm:p-5'>
    <div className='flex flex-wrap items-center gap-3'>
      <div className='flex rounded-lg bg-white/5 p-0.5 text-[12px]'>
        {['Cost', 'Tokens', 'Limits'].map((tab) => (
          <span
            key={tab}
            className={`rounded-md px-2.5 py-1 ${tab === 'Cost' ? 'bg-white text-black' : 'text-muted-foreground'}`}
          >
            {tab}
          </span>
        ))}
      </div>
      <div className='flex rounded-lg border border-white/10 p-0.5 text-[12px] sm:ml-auto'>
        {RANGES.map((range) => {
          const switches = range === '7 days' || range === '30 days'
          if (!switches) return <RangeChip key={range} label={range} />
          const startsActive = range === '7 days'
          return (
            <span key={range} className='relative'>
              <span className={`grid ${startsActive ? '' : 'demo-target'}`}>
                <RangeChip label={range} active={startsActive} className='demo-before' />
                <RangeChip label={range} active={!startsActive} className='demo-after' />
              </span>
              {startsActive ? null : <Pointer from={{ x: -140, y: 160 }} />}
            </span>
          )
        })}
      </div>
    </div>
    <div className='grid'>
      <div className='demo-before grid gap-4 sm:grid-cols-[12rem_minmax(0,1fr)]'>
        <Totals total='$41.80' claude='$28.40' codex='$13.40' sessions='26 sessions' />
        <Bars values={WEEK} tone='bg-orange' />
      </div>
      <div className='grid gap-4 demo-after sm:grid-cols-[12rem_minmax(0,1fr)]'>
        <Totals total='$162.35' claude='$104.10' codex='$58.25' sessions='118 sessions' />
        <Bars values={MONTH} tone='bg-orange' />
      </div>
    </div>
    <div className='mt-auto grid gap-2 border-t border-white/10 pt-3 text-[12px] sm:grid-cols-3'>
      {[
        { label: 'Input', value: '18.2M tokens' },
        { label: 'Cache reads', value: '412M tokens' },
        { label: 'Output', value: '2.9M tokens' }
      ].map((row) => (
        <p key={row.label} className='flex justify-between gap-2 sm:flex-col'>
          <span className='text-muted-foreground'>{row.label}</span>
          <span className='font-mono text-white'>{row.value}</span>
        </p>
      ))}
    </div>
  </div>
)

const Totals = ({ total, claude, codex, sessions }: Record<'total' | 'claude' | 'codex' | 'sessions', string>) => (
  <div className='flex flex-col gap-2'>
    <p className='text-[11px] text-muted-foreground'>Estimated cost</p>
    <p className='font-mono text-3xl font-semibold tracking-tight text-white'>{total}</p>
    <p className='text-[11px] text-muted-foreground'>{sessions}</p>
    <p className='mt-2 flex items-center gap-2'>
      <AgentLogo agent='claude' />
      Claude Code
      <span className='ml-auto font-mono'>{claude}</span>
    </p>
    <p className='flex items-center gap-2'>
      <AgentLogo agent='codex' />
      Codex
      <span className='ml-auto font-mono'>{codex}</span>
    </p>
  </div>
)
