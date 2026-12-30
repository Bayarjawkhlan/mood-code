import { plural } from '@lingui/core/macro'
import { useLingui } from '@lingui/react/macro'
import { useMemo } from 'react'
import type { ViewerLabels } from '@mood-code/viewers'

export const useViewerLabels = (): ViewerLabels => {
  const { t } = useLingui()
  return useMemo(
    () => ({
      loading: t`Loading…`,
      search: t`Search rows`,
      noRows: t`No rows`,
      rows: (count) => plural(count, { one: '# row', other: '# rows' }),
      someRows: (count) => plural(count, { one: 'At least # row', other: 'At least # rows' }),
      cutRows: (count) =>
        plural(count, { one: 'First # row of a longer file', other: 'First # rows of a longer file' }),
      sortBy: (column) => t`Sort by ${column}`,
      column: (number) => t`Column ${number}`,
      table: t`Table`,
      noTables: t`This database has no tables.`,
      play: t`Play animation`,
      pause: t`Pause animation`,
      wireframe: t`Wireframe`,
      grid: t`Floor grid`,
      resetView: t`Reset view`,
      triangles: (count) => plural(count, { one: '# triangle', other: '# triangles' }),
      size: (size) => t`Size ${size}`,
      modelFailed: (reason) => t`Could not show the model: ${reason}`,
      compressedModel: t`This model is compressed with Draco, Meshopt or KTX2, which has no preview yet.`,
      noWebgl: t`This computer cannot draw 3D here.`,
      diagramFailed: (reason) => t`Could not draw the diagram: ${reason}`,
      notebookFailed: t`This file is not a notebook that can be read. The code view shows its text.`,
      emptyNotebook: t`This notebook has no cells.`,
      output: t`Output`,
      fontFailed: t`This font cannot be read.`,
      zoomIn: t`Zoom in`,
      zoomOut: t`Zoom out`,
      failed: (reason) => t`Could not read it: ${reason}`
    }),
    [t]
  )
}
