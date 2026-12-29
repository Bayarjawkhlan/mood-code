import { Trans, useLingui } from '@lingui/react/macro'
import { useEffect, useRef, useState } from 'react'
import type { KeyboardEvent } from 'react'
import type { PreviewKind } from '@mood-code/viewers/kinds'
import { Button } from '@/components/ui/button'
import { ImageViewer } from '@/features/composer/components/image-viewer'
import { baseName, relativeTo } from '@/features/files/paths'
import { usePathScope } from '@/features/response-links/utils'
import { formatSize } from '@/features/worktrees/names'
import { ipc } from '@/lib/ipc'
import type { PreviewInfo } from '@/lib/ipc'
import { cn } from '@/lib/utils'
import { ArrowUpRightIcon, FileDownIcon } from 'lucide-react'
import { HTML_SANDBOX, PAGE_WIDTH, PREVIEW_HEIGHT } from '../constants'
import { markdownTitle } from '../detect'
import { useLoads } from '../remote'
import type { PreviewRef } from '../types'
import { exportPreviewFile, kindLabel, openInTab, previewSrc } from '../utils'
import { DocumentMarkdown } from './document-markdown'
import { LiveBody } from './live-body'
import { RemoteLoad } from './remote-load'
import { DatabaseStill, FontStill, MediaStill, ModelStill, TextStill } from './stills'

// A click starts these in the card. The others open in a tab.
const LIVE_KINDS: ReadonlyArray<PreviewKind> = ['video', 'audio', 'model']

type PreviewCardProps = { root: string; preview: PreviewRef }

export const PreviewCard = ({ root, preview }: PreviewCardProps) => {
  const { t } = useLingui()

  const scope = usePathScope()

  const [info, setInfo] = useState<PreviewInfo | null>(null)
  const [isViewerOpen, setViewerOpen] = useState(false)
  const [isLive, setLive] = useState(false)

  const loaded = useLoads((state) => state.finished[preview.path])

  const { path, kind, version } = preview
  useEffect(() => {
    let isCurrent = true
    ipc.previewRead(root, path).then(
      (read) => {
        if (isCurrent) setInfo(read)
      },
      () => {
        if (isCurrent) setInfo(null)
      }
    )
    return () => {
      isCurrent = false
    }
  }, [root, path, version, loaded])

  const handleOpen = () => openInTab(path, scope)

  const comesAlive = LIVE_KINDS.includes(kind) && info?.isTooLarge === false

  const isPressable = !isLive && info?.needsLoad === false

  const handlePress = () => {
    if (comesAlive) setLive(true)
    else if (kind === 'image' || kind === 'svg') setViewerOpen(true)
    else handleOpen()
  }

  const handleKeyDown = (event: KeyboardEvent) => {
    if (event.key !== 'Enter' && event.key !== ' ') return
    event.preventDefault()
    handlePress()
  }

  if (info === null) return null

  const name = baseName(path)
  const size = formatSize(info.size)
  const src = previewSrc(path, info.modifiedMs)
  const title = info.title ?? (info.text === null ? null : markdownTitle(info.text)) ?? name
  return (
    <figure className='overflow-hidden rounded border border-line bg-panel'>
      <div className='flex h-7 items-center gap-3 border-b border-line bg-rail px-2.5'>
        <span aria-hidden className='flex w-10 shrink-0 gap-1.5'>
          <span className='size-[7px] rounded-full bg-line2' />
          <span className='size-[7px] rounded-full bg-line2' />
          <span className='size-[7px] rounded-full bg-line2' />
        </span>
        <span className='min-w-0 flex-1 truncate text-center font-mono text-[11.5px] text-muted-foreground'>
          {name}
        </span>
        <span aria-hidden className='w-10 shrink-0' />
      </div>
      <div
        {...(isPressable
          ? {
              role: 'button',
              tabIndex: 0,
              'aria-label': comesAlive ? t`Play ${name} here` : t`Open ${name}`,
              onClick: handlePress,
              onKeyDown: handleKeyDown
            }
          : {})}
        className={cn('relative overflow-hidden bg-background', isPressable && 'cursor-pointer focus-ring')}
        style={{ height: PREVIEW_HEIGHT }}
      >
        {info.isTooLarge ? (
          <p className='flex size-full items-center justify-center text-[13px] text-muted-foreground'>
            <Trans>Too large to preview ({size})</Trans>
          </p>
        ) : info.needsLoad ? (
          <RemoteLoad path={path} size={info.size} />
        ) : isLive ? (
          <LiveBody kind={kind} path={path} src={src} name={name} />
        ) : (
          <PreviewBody kind={kind} path={path} version={info.modifiedMs} src={src} name={name} text={info.text} />
        )}
      </div>
      <figcaption className='flex items-center gap-3 border-t border-line px-3 py-2.5'>
        <div className='min-w-0 flex-1'>
          <div className='truncate text-[13px] font-medium text-foreground'>{title}</div>
          <div className='truncate font-mono text-[11.5px] text-muted-foreground'>
            {kindLabel(kind)} · {relativeTo(root, path)}
          </div>
        </div>
        <Button type='button' variant='outline' size='sm' onClick={() => void exportPreviewFile(root, path)}>
          <FileDownIcon />
          <Trans>Export</Trans>
        </Button>
        <Button type='button' size='sm' onClick={handleOpen}>
          <Trans>Open</Trans>
          <ArrowUpRightIcon data-icon='inline-end' />
        </Button>
      </figcaption>
      {kind === 'image' || kind === 'svg' ? (
        <ImageViewer
          images={[{ name, previewUrl: src }]}
          index={isViewerOpen ? 0 : null}
          onIndexChange={() => setViewerOpen(true)}
          onClose={() => setViewerOpen(false)}
        />
      ) : null}
    </figure>
  )
}

type PreviewBodyProps = {
  kind: PreviewRef['kind']
  path: string
  version: number
  src: string
  name: string
  text: string | null
}

const PreviewBody = ({ kind, path, version, src, name, text }: PreviewBodyProps) => {
  switch (kind) {
    case 'html':
      return <PagePreview src={src} name={name} />
    case 'pdf':
      // No `sandbox`: WebKit draws no PDF in a sandboxed frame. The frame is another origin and gets no IPC.
      return (
        <iframe
          src={`${src}#toolbar=0&view=FitH`}
          title={name}
          tabIndex={-1}
          loading='lazy'
          className='pointer-events-none size-full border-0'
        />
      )
    case 'image':
    case 'svg':
      return <img src={src} alt={name} draggable={false} className='size-full object-contain p-4' />
    case 'video':
    case 'audio':
      return <MediaStill kind={kind} src={src} name={name} />
    case 'model':
      return <ModelStill path={path} src={src} name={name} />
    case 'table':
    case 'notebook':
    case 'diagram':
      return <TextStill kind={kind} path={path} text={text ?? ''} />
    case 'database':
      return <DatabaseStill path={path} version={version} />
    case 'font':
      return <FontStill src={src} />
    case 'markdown':
      return (
        <div className='pointer-events-none px-5 py-4 text-[12px]'>
          <DocumentMarkdown path={path} text={text ?? ''} />
        </div>
      )
  }
}

const PagePreview = ({ src, name }: { src: string; name: string }) => {
  const frameRef = useRef<HTMLDivElement>(null)
  const [scale, setScale] = useState(0.5)

  useEffect(() => {
    const frame = frameRef.current
    if (!frame) return
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setScale(entry.contentRect.width / PAGE_WIDTH)
    })
    observer.observe(frame)
    return () => observer.disconnect()
  }, [])

  return (
    <div ref={frameRef} className='absolute inset-0'>
      <iframe
        src={src}
        title={name}
        sandbox={HTML_SANDBOX}
        referrerPolicy='no-referrer'
        tabIndex={-1}
        loading='lazy'
        // A page without a background is white in a browser, not the card's colour.
        className='pointer-events-none absolute top-0 left-0 origin-top-left border-0 bg-white'
        style={{ width: PAGE_WIDTH, height: PREVIEW_HEIGHT / scale, transform: `scale(${scale})` }}
      />
    </div>
  )
}
