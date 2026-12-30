import { lazy } from 'react'

// three.js is large, so it loads with the first model.
export const ModelViewer = lazy(() =>
  import('@mood-code/viewers/model').then((module) => ({ default: module.ModelViewer }))
)
