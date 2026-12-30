'use dom'

import { type CSSProperties, useCallback, useEffect, useMemo, useState } from 'react'

import { type Messages, setupI18n } from '@lingui/core'
import type { DatabaseQuery, DatabaseRows, DatabaseTable } from '@mood-code/protocol'
import {
  DatabaseViewer,
  DiagramViewer,
  FontViewer,
  type ModelFormat,
  NotebookViewer,
  PAGE_ROWS,
  type TableQuery,
  TableViewer,
  ZoomPane,
  delimitedSource
} from '@mood-code/viewers'
import { ModelViewer } from '@mood-code/viewers/model'
import '@mood-code/viewers/styles.css'
import type { DOMProps } from 'expo/dom'
import Markdown from 'react-markdown'
import remarkGfm from 'remark-gfm'

import { viewerLabels } from '@/features/previews/labels'

import './viewer-dom.css'

export type SharedKind = 'svg' | 'table' | 'notebook' | 'diagram' | 'model' | 'font' | 'database'

type Props = {
  kind: SharedKind
  name: string
  extension: string
  isDark: boolean
  colors: Record<string, string>
  locale: string
  messages: Messages
  // Null after the last piece.
  readPiece: (index: number) => Promise<string | null>
  readTables: () => Promise<DatabaseTable[]>
  readRows: (query: DatabaseQuery) => Promise<DatabaseRows>
  dom?: DOMProps
}

const REMARK_PLUGINS = [remarkGfm]

function Note({ text }: { text: string }) {
  return (
    <div className='note'>
      <Markdown
        remarkPlugins={REMARK_PLUGINS}
        components={{ a: ({ children }) => <u>{children}</u>, img: ({ alt }) => <em>{alt}</em> }}
      >
        {text}
      </Markdown>
    </div>
  )
}

async function readFile(readPiece: Props['readPiece']) {
  const pieces: Uint8Array<ArrayBuffer>[] = []
  for (let index = 0; ; index++) {
    const piece = await readPiece(index)
    if (piece === null) return new Blob(pieces)
    pieces.push(Uint8Array.from(atob(piece), (char) => char.charCodeAt(0)))
  }
}

export default function ViewerDom(props: Props) {
  const { kind, name, extension, isDark, colors, locale, messages, readPiece, readTables, readRows } = props
  const [file, setFile] = useState<Blob | null>(null)
  const [text, setText] = useState<string | null>(null)
  const [failure, setFailure] = useState<string | null>(null)
  const labels = useMemo(
    () => viewerLabels(setupI18n({ locale, messages: { [locale]: messages } })),
    [locale, messages]
  )

  useEffect(() => {
    if (kind === 'database') return
    let isCurrent = true
    const read = async () => {
      const blob = await readFile(readPiece)
      const content = kind === 'model' || kind === 'font' ? '' : await blob.text()
      if (!isCurrent) return
      setText(content)
      setFile(blob)
    }
    read().catch((error: unknown) => {
      if (isCurrent) setFailure(error instanceof Error ? error.message : String(error))
    })
    return () => {
      isCurrent = false
    }
    // The bridge makes the functions anew on every render of the parent; the file is read once.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kind, name])

  const url = useMemo(() => (kind === 'model' && file ? URL.createObjectURL(file) : null), [kind, file])
  const loadFont = useCallback(() => file?.arrayBuffer() ?? Promise.reject(new Error(name)), [file, name])
  const table = useMemo(
    () => (kind === 'table' && text !== null ? delimitedSource(text, extension === 'tsv' ? '\t' : undefined) : null),
    [kind, text, extension]
  )
  const database = useMemo(
    () => ({
      tables: () => readTables(),
      rows: async (
        { name: tableName, columns }: Pick<DatabaseTable, 'name'> & { columns: readonly string[] },
        { offset, search, sort }: TableQuery
      ) =>
        readRows({
          table: tableName,
          offset,
          limit: PAGE_ROWS,
          search,
          sortColumn: sort === null ? null : (columns[sort.column] ?? null),
          isDescending: sort?.isDescending ?? false
        })
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [name]
  )

  let body
  if (kind === 'database') body = <DatabaseViewer source={database} name={name} labels={labels} />
  else if (failure !== null) body = <p className='mv-message'>{labels.failed(failure)}</p>
  else if (file === null || text === null) body = <p className='mv-message'>{labels.loading}</p>
  else if (table) body = <TableViewer source={table} name={name} labels={labels} />
  else if (url !== null) body = <ModelViewer url={url} format={extension as ModelFormat} name={name} labels={labels} />
  else if (kind === 'notebook') body = <NotebookViewer text={text} Markdown={Note} labels={labels} />
  else if (kind === 'diagram') body = <DiagramViewer text={text} isDark={isDark} labels={labels} />
  else if (kind === 'font') body = <FontViewer load={loadFont} labels={labels} />
  else
    body = (
      <ZoomPane labels={labels}>
        <img src={`data:image/svg+xml;utf8,${encodeURIComponent(text)}`} alt={name} draggable={false} />
      </ZoomPane>
    )

  return (
    <div className='viewer' data-scheme={isDark ? 'dark' : 'light'} style={colors as CSSProperties}>
      {body}
    </div>
  )
}
