import { Trans, useLingui } from '@lingui/react/macro'
import type { ReactNode } from 'react'
import { Spinner } from '@/components/ui/spinner'
import { CopyIcon, GlobeIcon, SquareIcon } from 'lucide-react'
import { useActivityPanel } from '../store'
import type { PortItem, PortsView } from '../types'
import { copyPortUrl, openPortInBrowser, subjectTitle, whereName } from '../utils'

export const PortsList = ({ view, error }: { view: PortsView | null; error: string | null }) => {
  if (view === null) {
    return (
      <div className='flex h-full items-center justify-center p-6 text-sm text-muted-foreground'>
        {error ?? <Spinner />}
      </div>
    )
  }

  return (
    <div className='flex flex-col gap-3 p-2.5'>
      <Section title={<Trans>From Mood Code</Trans>} items={view.own} empty={<Trans>No ports from Mood Code</Trans>} />
      <Section title={<Trans>Other apps</Trans>} items={view.other} empty={<Trans>No other listening ports</Trans>} />
      <p className='px-1.5 text-xs text-muted-foreground'>
        <Trans>Listening ports on this Mac. A port started by a thread or a terminal shows where it came from.</Trans>
      </p>
    </div>
  )
}

type SectionProps = { title: ReactNode; items: Array<PortItem>; empty: ReactNode }

const Section = ({ title, items, empty }: SectionProps) => (
  <section className='flex flex-col'>
    <h3 className='flex items-center gap-1.5 px-1.5 pb-1 label'>
      {title}
      <span className='tabular-nums'>{items.length}</span>
    </h3>
    {items.length === 0 ? (
      <p className='px-1.5 py-1 text-sm text-muted-foreground'>{empty}</p>
    ) : (
      items.map((item) => <Port key={item.id} item={item} />)
    )}
  </section>
)

const Port = ({ item }: { item: PortItem }) => {
  const { t } = useLingui()
  const askStop = useActivityPanel((state) => state.askStop)

  const handleStop = () => {
    const { port } = item
    if (item.pid !== null)
      askStop({ pid: item.pid, threadId: null, name: item.process === '' ? t`Port ${port}` : item.process })
  }

  const pid = item.pid ?? 0
  const owner =
    item.subject === null || item.where === null
      ? null
      : item.subject.kind === 'app'
        ? 'Mood Code'
        : `${whereName(item.where)} · ${subjectTitle(item.subject)}`
  return (
    <div className='group flex min-h-10 items-center gap-2 rounded-md px-1.5 py-1 text-sm hover:bg-accent/60'>
      <span className='w-14 shrink-0 font-mono text-sm font-medium tabular-nums'>{item.port}</span>
      <div className='flex min-w-0 flex-1 flex-col'>
        <span className='flex min-w-0 items-baseline gap-2'>
          <span className='truncate'>{item.process === '' ? <Trans>Unknown process</Trans> : item.process}</span>
          <span className='shrink-0 font-mono text-[11px] text-muted-foreground'>{item.address}</span>
          {item.pid === null ? null : (
            <span className='shrink-0 font-mono text-[11px] text-muted-foreground'>{t`pid ${pid}`}</span>
          )}
        </span>
        {owner === null ? null : <span className='truncate text-xs text-fg2'>{owner}</span>}
      </div>
      <div className='flex shrink-0 items-center gap-0.5 opacity-0 group-focus-within:opacity-100 group-hover:opacity-100'>
        <button
          type='button'
          aria-label={t`Open in browser`}
          title={t`Open in browser`}
          className='icon-action'
          onClick={() => openPortInBrowser(item.port)}
        >
          <GlobeIcon />
        </button>
        <button
          type='button'
          aria-label={t`Copy URL`}
          title={t`Copy URL`}
          className='icon-action'
          onClick={() => void copyPortUrl(item.port)}
        >
          <CopyIcon />
        </button>
        {item.canStop ? (
          <button
            type='button'
            aria-label={t`Stop`}
            title={t`Stop`}
            className='icon-action hover:text-destructive'
            onClick={handleStop}
          >
            <SquareIcon />
          </button>
        ) : null}
      </div>
    </div>
  )
}
