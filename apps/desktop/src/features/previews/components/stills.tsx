import { Trans } from '@lingui/react/macro'
import { useEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode, RefObject } from 'react'
import { Diagram, FontViewer, NotebookViewer, delimitedSource } from '@mood-code/viewers'
import type { DatabaseTable } from '@mood-code/viewers'
import { extensionOf } from '@mood-code/viewers/kinds'
import type { PreviewKind } from '@mood-code/viewers/kinds'
import { useSettings } from '@/features/settings/store'
import { customThemes, themeScheme } from '@/features/themes/utils'
import { BoxIcon, PlayIcon } from 'lucide-react'
import { PREVIEW_HEIGHT } from '../constants'
import { readTables } from '../database'
import { useViewerLabels } from '../labels'
import { modelFormatOf } from '../utils'
import { DocumentMarkdown } from './document-markdown'

const STILL_WIDTH = 720

const STILL_ROWS = 9

const STILL_COLUMNS = 8

const STILL_CELLS = 4

const Note = ({ children }: { children: ReactNode }) => (
  <p className='flex size-full items-center justify-center p-6 text-center text-[13px] text-muted-foreground'>
    {children}
  </p>
)

const PlayMark = () => (
  <span aria-hidden className='absolute inset-0 flex items-center justify-center'>
    <span className='flex size-11 items-center justify-center rounded-full bg-black/55 text-white'>
      <PlayIcon className='size-5 fill-current' />
    </span>
  </span>
)

// Cards far below in a thread do not read their file until they come near.
const useIsNear = (ref: RefObject<HTMLElement | null>) => {
  const [isNear, setNear] = useState(false)
  useEffect(() => {
    if (!ref.current || isNear) return
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) setNear(true)
      },
      { rootMargin: '400px 0px' }
    )
    observer.observe(ref.current)
    return () => observer.disconnect()
  }, [ref, isNear])
  return isNear
}

export const MediaStill = ({ kind, src, name }: { kind: PreviewKind; src: string; name: string }) => {
  const hostRef = useRef<HTMLDivElement>(null)
  const isNear = useIsNear(hostRef)
  return (
    <div ref={hostRef} className='relative size-full'>
      {kind === 'video' && isNear ? (
        // WebKit draws no frame of a video that is only loaded, but it does for a place in it.
        <video
          src={`${src}#t=0.1`}
          preload='metadata'
          muted
          playsInline
          tabIndex={-1}
          aria-label={name}
          className='pointer-events-none size-full object-contain'
        />
      ) : null}
      <PlayMark />
    </div>
  )
}

export const ModelStill = ({ path, src, name }: { path: string; src: string; name: string }) => {
  const hostRef = useRef<HTMLDivElement>(null)
  const isNear = useIsNear(hostRef)
  const [still, setStill] = useState<{ src: string; image: string | null } | null>(null)

  useEffect(() => {
    const format = modelFormatOf(path)
    if (!isNear || format === null) return
    let isCurrent = true
    import('@mood-code/viewers/model')
      .then(({ modelStill }) => modelStill(src, format, STILL_WIDTH, PREVIEW_HEIGHT))
      .then(
        (image) => {
          if (isCurrent) setStill({ src, image })
        },
        (error: unknown) => {
          console.error('Could not draw the model', error)
          if (isCurrent) setStill({ src, image: null })
        }
      )
    return () => {
      isCurrent = false
    }
  }, [path, src, isNear])

  const image = still?.src === src ? still.image : null
  return (
    <div ref={hostRef} className='relative size-full'>
      {image === null ? (
        <Note>{still?.src === src ? <BoxIcon className='size-8' /> : <Trans>Loading…</Trans>}</Note>
      ) : (
        <img src={image} alt={name} draggable={false} className='size-full object-cover' />
      )}
      {image === null ? null : <PlayMark />}
    </div>
  )
}

type RowsStillProps = { columns: ReadonlyArray<string>; rows: ReadonlyArray<ReadonlyArray<string | null>> }

const RowsStill = ({ columns, rows }: RowsStillProps) => (
  <div className='markdown reply pointer-events-none p-3 text-[12px]'>
    <table>
      <thead>
        <tr>
          {columns.slice(0, STILL_COLUMNS).map((column, index) => (
            <th key={index}>{column}</th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.slice(0, STILL_ROWS).map((row, index) => (
          <tr key={index}>
            {columns.slice(0, STILL_COLUMNS).map((_, column) => (
              <td key={column} className='max-w-56 truncate whitespace-nowrap'>
                {row[column] ?? ''}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  </div>
)

const EVERY_ROW = { offset: 0, search: '', sort: null }

const TableStill = ({ path, text }: { path: string; text: string }) => {
  const source = useMemo(() => delimitedSource(text, extensionOf(path) === 'tsv' ? '\t' : undefined), [path, text])
  const [rows, setRows] = useState<RowsStillProps['rows']>([])

  useEffect(() => {
    let isCurrent = true
    void source.load(EVERY_ROW).then((page) => {
      if (isCurrent) setRows(page.rows)
    })
    return () => {
      isCurrent = false
    }
  }, [source])

  return <RowsStill columns={source.columns} rows={rows} />
}

type TextStillProps = { kind: 'table' | 'notebook' | 'diagram'; path: string; text: string }

export const TextStill = ({ kind, path, text }: TextStillProps) => {
  const labels = useViewerLabels()
  const isDark = useSettings((state) => themeScheme(state.theme, customThemes(state)) !== 'light')
  const NoteMarkdown = useMemo(
    () =>
      ({ text: note }: { text: string }) => <DocumentMarkdown path={path} text={note} />,
    [path]
  )
  switch (kind) {
    case 'table':
      return <TableStill path={path} text={text} />
    case 'notebook':
      return (
        <div className='pointer-events-none'>
          <NotebookViewer text={text} Markdown={NoteMarkdown} maxCells={STILL_CELLS} labels={labels} />
        </div>
      )
    case 'diagram':
      return (
        <div className='pointer-events-none size-full p-3'>
          <Diagram text={text} isDark={isDark} labels={labels} />
        </div>
      )
  }
}

export const DatabaseStill = ({ path, version }: { path: string; version: number }) => {
  const [tables, setTables] = useState<ReadonlyArray<DatabaseTable> | null>(null)

  useEffect(() => {
    let isCurrent = true
    readTables(path).then(
      (found) => {
        if (isCurrent) setTables(found)
      },
      (error: unknown) => {
        console.error('Could not read the database', error)
        if (isCurrent) setTables([])
      }
    )
    return () => {
      isCurrent = false
    }
  }, [path, version])

  if (tables === null) return null
  if (tables.length === 0)
    return (
      <Note>
        <Trans>No tables to show</Trans>
      </Note>
    )
  return (
    <ul className='flex flex-col gap-1.5 p-4 font-mono text-[12px]'>
      {tables.map(({ name, columns }) => (
        <li key={name} className='truncate'>
          <span className='font-medium text-foreground'>{name}</span>{' '}
          <span className='text-muted-foreground'>{columns.join(', ')}</span>
        </li>
      ))}
    </ul>
  )
}

export const FontStill = ({ src }: { src: string }) => {
  const labels = useViewerLabels()
  const load = useMemo(
    () => async () => {
      const response = await fetch(src)
      return response.arrayBuffer()
    },
    [src]
  )
  return (
    <div className='pointer-events-none'>
      <FontViewer load={load} isShort labels={labels} />
    </div>
  )
}
