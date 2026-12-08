import { Trans, useLingui } from '@lingui/react/macro'
import { useEffect, useState } from 'react'
import { ImageViewer } from '@/features/composer/components/image-viewer'
import { useTranslate } from '@/lib/i18n'
import { ipc } from '@/lib/ipc'
import { ChevronRightIcon, SmartphoneIcon } from 'lucide-react'
import { SIMULATOR_ACTION_LABEL } from '../constants'
import type { SimulatorCall } from '../tool-call'

type ScreenshotProps = { path: string; device: string | null }

const Screenshot = ({ path, device }: ScreenshotProps) => {
  const { t } = useLingui()

  const [url, setUrl] = useState<string | null>(null)
  const [isViewerOpen, setIsViewerOpen] = useState(false)

  useEffect(() => {
    let isCurrent = true
    ipc
      .simulatorScreenshotUrl(path)
      .then((dataUrl) => {
        if (isCurrent) setUrl(dataUrl)
      })
      .catch(() => {
        if (isCurrent) setUrl(null)
      })
    return () => {
      isCurrent = false
    }
  }, [path])

  if (url === null) return null
  const name = device ? t`Screenshot of ${device}` : t`Screenshot`
  return (
    <>
      <button
        type='button'
        aria-label={t`Open ${name}`}
        onClick={() => setIsViewerOpen(true)}
        className='mx-2 mb-2 block w-fit cursor-zoom-in overflow-hidden rounded-md border bg-background focus-visible:outline-2 focus-visible:outline-ring'
      >
        <img src={url} alt={name} draggable={false} className='max-h-72 w-auto object-contain' />
      </button>
      <ImageViewer
        images={[{ name, previewUrl: url }]}
        index={isViewerOpen ? 0 : null}
        onIndexChange={() => undefined}
        onClose={() => setIsViewerOpen(false)}
      />
    </>
  )
}

type SimulatorToolCardProps = { call: SimulatorCall; isRunning: boolean; isError: boolean }

export const SimulatorToolCard = ({ call, isRunning, isError }: SimulatorToolCardProps) => {
  const translate = useTranslate()

  return (
    <div className='rounded-md border bg-muted/40 text-xs'>
      <details className='group'>
        <summary className='flex cursor-default list-none items-center gap-1.5 px-2 py-1.5 text-muted-foreground'>
          <ChevronRightIcon className='size-3 shrink-0 transition-transform group-open:rotate-90' />
          <SmartphoneIcon className='size-3.5 shrink-0' />
          <span className='shrink-0 font-medium text-foreground'>{translate(SIMULATOR_ACTION_LABEL[call.action])}</span>
          {call.device ? <span className='min-w-0 truncate'>{call.device}</span> : null}
          {isRunning ? (
            <span className='ml-auto shrink-0'>
              <Trans>running…</Trans>
            </span>
          ) : null}
          {isError ? (
            <span className='ml-auto shrink-0 text-destructive'>
              <Trans>failed</Trans>
            </span>
          ) : null}
        </summary>
        {call.output ? (
          <pre className='max-h-64 overflow-auto border-t px-2 py-1.5 font-mono text-[11px] whitespace-pre-wrap select-text'>
            {call.output}
          </pre>
        ) : null}
      </details>
      {call.screenshot && !isError ? <Screenshot path={call.screenshot} device={call.device} /> : null}
    </div>
  )
}
