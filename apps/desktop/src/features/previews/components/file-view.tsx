import { Trans, useLingui } from '@lingui/react/macro'
import { Suspense, useEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import {
  DatabaseViewer,
  DiagramViewer,
  FontViewer,
  NotebookViewer,
  TableViewer,
  ZoomPane,
  delimitedSource
} from '@mood-code/viewers'
import { extensionOf, previewKind } from '@mood-code/viewers/kinds'
import { Button } from '@/components/ui/button'
import { useDocumentText } from '@/features/editor/document-text'
import { useStatus } from '@/features/editor/status'
import { useEditor } from '@/features/editor/store'
import { isRemotePath } from '@/features/environments/mirror'
import { baseName, parentFolder } from '@/features/files/paths'
import { useSettings } from '@/features/settings/store'
import { customThemes, themeScheme } from '@/features/themes/utils'
import { projectRootOf } from '@/features/workspace/project-root'
import { formatSize } from '@/features/worktrees/names'
import type { PreviewInfo } from '@/lib/ipc'
import { databaseSource } from '../database'
import { useFileInfo } from '../file-info'
import { useViewerLabels } from '../labels'
import { useLoads } from '../remote'
import { modelFormatOf, openInDefaultApp, previewSrc } from '../utils'
import { DocumentMarkdown } from './document-markdown'
import { HtmlView } from './html-view'
import { ModelViewer } from './lazy-model'
import { RemoteLoad } from './remote-load'

const Message = ({ children }: { children: ReactNode }) => (
  <div className='flex size-full flex-col items-center justify-center gap-3 p-6 text-center text-sm text-muted-foreground'>
    {children}
  </div>
)

const OpenElsewhere = ({ path, children }: { path: string; children: ReactNode }) => (
  <Message>
    {children}
    <Button
      size='sm'
      variant='outline'
      onClick={() => void openInDefaultApp(projectRootOf(path) ?? parentFolder(path), path)}
    >
      <Trans>Open in default app</Trans>
    </Button>
  </Message>
)

const TooLarge = ({ path, size: bytes }: { path: string; size: number }) => {
  const size = formatSize(bytes)
  return (
    <OpenElsewhere path={path}>
      <Trans>This file is too large to preview ({size}).</Trans>
    </OpenElsewhere>
  )
}

type FileViewProps = { groupId: string; path: string }

export const FileView = ({ groupId, path }: FileViewProps) => {
  const { t } = useLingui()
  const isFocused = useEditor((state) => state.focusedGroupId === groupId)
  const hostRef = useRef<HTMLDivElement>(null)

  // Without the focus in the editor its keys, like the one that closes the tab, would go somewhere else.
  useEffect(() => {
    if (isFocused && !hostRef.current?.contains(document.activeElement)) hostRef.current?.focus({ preventScroll: true })
  }, [isFocused])

  const name = baseName(path)
  return (
    <div
      ref={hostRef}
      tabIndex={-1}
      role='region'
      aria-label={t`Preview of ${name}`}
      className='relative min-h-0 flex-1 overflow-auto outline-none select-text'
    >
      <FileContent groupId={groupId} path={path} />
    </div>
  )
}

const FileContent = (props: FileViewProps) =>
  isRemotePath(props.path) ? <RemoteContent {...props} /> : <LoadedContent {...props} />

const RemoteContent = (props: FileViewProps) => {
  const { info, error } = useFileInfo(props.path)
  const loading = useLoads((state) => state.loads[props.path])
  // Its details come only when the load that already runs is over.
  if (loading) return <RemoteLoad path={props.path} size={loading.size} />
  if (error !== null) return <Message>{error}</Message>
  if (info === null)
    return (
      <Message>
        <Trans>Loading…</Trans>
      </Message>
    )
  if (info.needsLoad) return <RemoteLoad path={props.path} size={info.size} />
  return <LoadedContent {...props} />
}

const LoadedContent = ({ groupId, path }: FileViewProps) => {
  switch (previewKind(path)) {
    case 'markdown':
    case 'svg':
    case 'table':
    case 'notebook':
    case 'diagram':
      return <TextFileView groupId={groupId} path={path} />
    default:
      return <DiskFileView groupId={groupId} path={path} />
  }
}

const useIsDark = () => useSettings((state) => themeScheme(state.theme, customThemes(state)) !== 'light')

const TextFileView = ({ groupId, path }: FileViewProps) => {
  const isDark = useIsDark()
  const { text, error } = useDocumentText(groupId, path)
  const labels = useViewerLabels()
  // Pictures in the text come through the preview scheme, which this opens for the project.
  const { info, error: infoError } = useFileInfo(path)
  const isStart = useStatus((state) => state.large[path]?.cutFrom != null)

  const kind = previewKind(path)
  const table = useMemo(() => {
    if (kind !== 'table' || text === null) return null
    const source = delimitedSource(text, extensionOf(path) === 'tsv' ? '\t' : undefined)
    return isStart ? { ...source, isCut: true } : source
  }, [kind, path, text, isStart])
  const NotebookMarkdown = useMemo(
    () =>
      ({ text: note }: { text: string }) => <DocumentMarkdown path={path} text={note} />,
    [path]
  )

  if (error !== null) return <Message>{error}</Message>
  // A table draws only the rows in view; the rest draw all of the text at once.
  if (info?.isTooLarge && kind !== 'table') return <TooLarge path={path} size={info.size} />
  if (text === null || (info === null && infoError === null)) return null
  if (text.trim() === '')
    return (
      <Message>
        <Trans>This file is empty.</Trans>
      </Message>
    )
  if (table) return <TableViewer source={table} name={baseName(path)} labels={labels} />
  switch (kind) {
    case 'svg':
      return (
        <ZoomPane labels={labels}>
          <img src={`data:image/svg+xml;utf8,${encodeURIComponent(text)}`} alt={baseName(path)} draggable={false} />
        </ZoomPane>
      )
    case 'notebook':
      return <NotebookViewer text={text} Markdown={NotebookMarkdown} labels={labels} />
    case 'diagram':
      return <DiagramViewer text={text} isDark={isDark} labels={labels} />
    default:
      return (
        <div className='mx-auto max-w-[820px] px-8 pt-6 pb-16 text-[14.5px]'>
          <DocumentMarkdown path={path} text={text} />
        </div>
      )
  }
}

const DiskFileView = ({ groupId, path }: FileViewProps) => {
  const { info, error } = useFileInfo(path)
  if (error !== null) return <Message>{error}</Message>
  if (info === null) return null
  if (info.isTooLarge) return <TooLarge path={path} size={info.size} />
  if (previewKind(path) === 'html') return <HtmlView groupId={groupId} path={path} version={info.modifiedMs} />
  return <DiskViewer path={path} info={info} />
}

const DiskViewer = ({ path, info }: { path: string; info: PreviewInfo }) => {
  const labels = useViewerLabels()
  const [failedSrc, setFailedSrc] = useState<string | null>(null)
  const [dimensions, setDimensions] = useState('')

  const name = baseName(path)
  const src = previewSrc(path, info.modifiedMs)
  const version = info.modifiedMs
  const loadFont = useMemo(
    () => async () => {
      const response = await fetch(previewSrc(path, version))
      return response.arrayBuffer()
    },
    [path, version]
  )
  const database = useMemo(() => databaseSource(path, version), [path, version])

  if (failedSrc === src)
    return (
      <OpenElsewhere path={path}>
        <Trans>This file cannot be shown here.</Trans>
      </OpenElsewhere>
    )
  const handleError = () => setFailedSrc(src)
  switch (previewKind(path)) {
    case 'image': {
      const size = formatSize(info.size)
      return (
        <ZoomPane labels={labels} note={dimensions === '' ? size : `${dimensions} · ${size}`}>
          <img
            src={src}
            alt={name}
            draggable={false}
            onError={handleError}
            onLoad={({ currentTarget: { naturalWidth, naturalHeight } }) =>
              setDimensions(`${naturalWidth} × ${naturalHeight}`)
            }
          />
        </ZoomPane>
      )
    }
    case 'pdf':
      // No `sandbox`: WebKit draws no PDF in a sandboxed frame. The frame is another origin and gets no IPC.
      return <iframe src={src} title={name} className='block size-full border-0' />
    case 'video':
      return (
        <div className='flex size-full items-center justify-center p-4'>
          <video
            key={src}
            src={src}
            controls
            playsInline
            onError={handleError}
            className='max-h-full max-w-full rounded'
          />
        </div>
      )
    case 'audio':
      return (
        <div className='flex size-full flex-col items-center justify-center gap-4 p-6 text-sm text-muted-foreground'>
          {name}
          <audio key={src} src={src} controls onError={handleError} className='w-full max-w-md' />
        </div>
      )
    case 'model': {
      const format = modelFormatOf(path)
      return format === null ? null : (
        <Suspense fallback={null}>
          <ModelViewer url={src} format={format} name={name} labels={labels} />
        </Suspense>
      )
    }
    case 'database':
      return <DatabaseViewer source={database} name={name} labels={labels} />
    case 'font':
      return <FontViewer load={loadFont} labels={labels} />
    default:
      return null
  }
}
