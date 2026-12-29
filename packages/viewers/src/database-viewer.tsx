import { useEffect, useMemo, useState } from 'react'
import { DEFAULT_LABELS } from './labels'
import type { ViewerLabels } from './labels'
import { TableViewer } from './table-viewer'
import type { TablePage, TableQuery } from './types'

export type DatabaseTable = { name: string; columns: ReadonlyArray<string> }

export type DatabaseSource = {
  tables: () => Promise<ReadonlyArray<DatabaseTable>>
  rows: (table: DatabaseTable, query: TableQuery) => Promise<TablePage>
}

type DatabaseViewerProps = { source: DatabaseSource; name: string; labels?: ViewerLabels }

export const DatabaseViewer = ({ source, name, labels = DEFAULT_LABELS }: DatabaseViewerProps) => {
  const [tables, setTables] = useState<ReadonlyArray<DatabaseTable> | null>(null)
  const [picked, setPicked] = useState<string | null>(null)
  const [failure, setFailure] = useState<string | null>(null)

  useEffect(() => {
    let isCurrent = true
    source.tables().then(
      (found) => {
        if (!isCurrent) return
        setTables(found)
        setFailure(null)
      },
      (error: unknown) => {
        if (isCurrent) setFailure(error instanceof Error ? error.message : String(error))
      }
    )
    return () => {
      isCurrent = false
    }
  }, [source])

  const table = tables?.find((item) => item.name === picked) ?? tables?.[0]
  const rows = useMemo(
    () => (table ? { columns: table.columns, load: (query: TableQuery) => source.rows(table, query) } : null),
    [source, table]
  )

  if (failure !== null || !tables || !table || !rows)
    return (
      <p className='mv-message' role='status'>
        {failure !== null ? labels.failed(failure) : tables ? labels.noTables : labels.loading}
      </p>
    )
  return (
    <div className='mv-database'>
      <div className='mv-tables'>
        {tables.map((item) => (
          <button
            key={item.name}
            type='button'
            aria-pressed={item === table}
            className='mv-table-name'
            onClick={() => setPicked(item.name)}
          >
            {item.name}
          </button>
        ))}
      </div>
      <TableViewer key={table.name} source={rows} name={`${name}: ${table.name}`} labels={labels} />
    </div>
  )
}
