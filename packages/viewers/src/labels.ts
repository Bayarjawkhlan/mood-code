const format = new Intl.NumberFormat()

export const DEFAULT_LABELS = {
  loading: 'Loading…',
  search: 'Search rows',
  noRows: 'No rows',
  rows: (count: number) => `${format.format(count)} ${count === 1 ? 'row' : 'rows'}`,
  someRows: (count: number) => `At least ${format.format(count)} ${count === 1 ? 'row' : 'rows'}`,
  cutRows: (count: number) => `First ${format.format(count)} rows of a longer file`,
  sortBy: (column: string) => `Sort by ${column}`,
  column: (number: number) => `Column ${number}`,
  table: 'Table',
  noTables: 'This database has no tables.',
  play: 'Play animation',
  pause: 'Pause animation',
  wireframe: 'Wireframe',
  grid: 'Floor grid',
  resetView: 'Reset view',
  triangles: (count: number) => `${format.format(count)} ${count === 1 ? 'triangle' : 'triangles'}`,
  size: (size: string) => `Size ${size}`,
  modelFailed: (reason: string) => `Could not show the model: ${reason}`,
  compressedModel: 'This model is compressed with Draco, Meshopt or KTX2, which has no preview yet.',
  noWebgl: 'This computer cannot draw 3D here.',
  diagramFailed: (reason: string) => `Could not draw the diagram: ${reason}`,
  notebookFailed: 'This file is not a notebook that can be read. The code view shows its text.',
  emptyNotebook: 'This notebook has no cells.',
  output: 'Output',
  fontFailed: 'This font cannot be read.',
  zoomIn: 'Zoom in',
  zoomOut: 'Zoom out',
  failed: (reason: string) => `Could not read it: ${reason}`
}

export type ViewerLabels = typeof DEFAULT_LABELS
