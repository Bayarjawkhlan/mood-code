import { t } from '@lingui/core/macro'
import type { Command, DatabaseQuery } from '@mood-code/protocol'
import { PAGE_ROWS } from '@mood-code/viewers'
import type { DatabaseSource } from '@mood-code/viewers'
import { parseRemotePath } from '@/features/environments/mirror'
import { ipc } from '@/lib/ipc'

const placeOf = (path: string) => {
  const at = parseRemotePath(path)
  return at?.projectId == null ? null : { ...at, projectId: at.projectId }
}

const ask = async (environmentId: string, command: Command) => {
  const outcome = await ipc.environmentRequest(environmentId, command)
  if (outcome.status === 'ok') return outcome.result
  if (outcome.error.code === 'unknownCommand') {
    throw new Error(t`Update Mood Code on the other computer to see this file.`)
  }
  throw new Error(outcome.error.message)
}

const unread = () => new Error(t`The other computer did not send the file.`)

// A database stays on its computer: only the rows on the screen are sent.
export const readTables = async (path: string) => {
  const at = placeOf(path)
  if (at === null) return ipc.previewTables(path)
  const { environmentId, projectId, relative } = at
  const result = await ask(environmentId, { type: 'databaseTables', projectId, path: relative })
  if (result.type !== 'databaseTables') throw unread()
  return result.tables
}

const readRows = async (path: string, query: DatabaseQuery) => {
  const at = placeOf(path)
  if (at === null) return ipc.previewRows(path, query)
  const { environmentId, projectId, relative } = at
  const result = await ask(environmentId, { type: 'databaseRows', projectId, path: relative, query })
  if (result.type !== 'databaseRows') throw unread()
  return result.page
}

// `version` makes a new source when the file changes, so its rows are read again.
export const databaseSource = (path: string, _version: number): DatabaseSource => ({
  tables: () => readTables(path),
  rows: (table, { offset, search, sort }) =>
    readRows(path, {
      table: table.name,
      offset,
      limit: PAGE_ROWS,
      search,
      sortColumn: sort === null ? null : (table.columns[sort.column] ?? null),
      isDescending: sort?.isDescending ?? false
    })
})
