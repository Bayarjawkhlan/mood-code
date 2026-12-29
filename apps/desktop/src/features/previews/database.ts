import { PAGE_ROWS } from '@mood-code/viewers'
import type { DatabaseSource } from '@mood-code/viewers'
import { ipc } from '@/lib/ipc'

// `version` makes a new source when the file changes, so its rows are read again.
export const databaseSource = (path: string, _version: number): DatabaseSource => ({
  tables: () => ipc.previewTables(path),
  rows: (table, { offset, search, sort }) =>
    ipc.previewRows(path, {
      table: table.name,
      offset,
      limit: PAGE_ROWS,
      search,
      sortColumn: sort === null ? null : (table.columns[sort.column] ?? null),
      isDescending: sort?.isDescending ?? false
    })
})
