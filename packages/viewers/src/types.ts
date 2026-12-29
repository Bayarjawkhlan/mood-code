export type Cell = string | null

export type TableSort = { column: number; isDescending: boolean }

export type TableQuery = { offset: number; search: string; sort: TableSort | null }

// `total` is null when counting takes too long; `hasMore` then says whether to ask on.
export type TablePage = { rows: ReadonlyArray<ReadonlyArray<Cell>>; total: number | null; hasMore: boolean }

export type TableSource = {
  columns: ReadonlyArray<string>
  isCut?: boolean
  load: (query: TableQuery) => Promise<TablePage>
}

export type ModelFormat = 'glb' | 'gltf' | 'stl' | 'obj'
