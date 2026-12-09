import { Trans, useLingui } from '@lingui/react/macro'
import type { ReactNode } from 'react'
import { Spinner } from '@/components/ui/spinner'
import { ipc } from '@/lib/ipc'
import { CopyIcon, ExternalLinkIcon, SquareIcon } from 'lucide-react'
import { portsView } from '../rows'
import { useActivityPanel } from '../store'
import type { PortItem } from '../types'
import { copyPortUrl, openPortInBrowser, subjectTitle, useActivityContext, usePolled, whereName } from '../utils'

export const PortsList = () => {
  const { data, error } = usePolled(ipc.activityPorts)
  const context = useActivityContext()

  if (data === null) {
    return (
      <div className='flex h-full items-center justify-center p-6 text-sm text-muted-foreground'>
        {error ?? <Spinner />}
      </div>
    )
  }

  const view = portsView(data, context)
  return (
    <div className='flex flex-col gap-3 p-2.5'>
      <Section title={<Trans>From Mood Code</Trans>} items={view.own} empty={<Trans>No ports from Mood Code</Trans>} />
      <Section title={<Trans>Other apps</Trans>} items={view.other} empty={<Trans>No other listening ports</Trans>} />
    </div>
  )
}

type SectionProps = { title: ReactNode; items: Array<PortItem>; empty: ReactNode }

const Section = ({ title, items, empty }: SectionProps) => (
  <section className='flex flex-col'>
    <h3 className='px-1.5 pb-1 text-xs font-medium text-muted-foreground'>{title}</h3>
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

  const owner =
    item.subject === null || item.where === null
      ? null
      : item.subject.kind === 'app'
        ? 'Mood Code'
        : `${whereName(item.where)} · ${subjectTitle(item.subject)}`
  return (
    <div className='group flex min-h-10 items-center gap-2 rounded-md px-1.5 py-1 text-sm hover:bg-accent/60'>
      <span className='w-12 shrink-0 font-mono text-sm tabular-nums'>{item.port}</span>
      <div className='flex min-w-0 flex-1 flex-col'>
        <span className='truncate'>
          {item.process === '' ? <Trans>Unknown process</Trans> : item.process}
          {owner === null ? null : <span className='text-muted-foreground'> · {owner}</span>}
        </span>
        <span className='truncate font-mono text-xs text-muted-foreground'>{item.address}</span>
      </div>
      <div className='flex shrink-0 items-center gap-0.5 opacity-0 group-focus-within:opacity-100 group-hover:opacity-100'>
        <button
          type='button'
          aria-label={t`Open in browser`}
          title={t`Open in browser`}
          className='icon-action'
          onClick={() => openPortInBrowser(item.port)}
        >
          <ExternalLinkIcon />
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
