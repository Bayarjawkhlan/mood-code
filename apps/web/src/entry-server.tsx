import { createMemoryHistory, RouterProvider } from '@tanstack/react-router'
import { renderToString } from 'react-dom/server'

import { NAV, pageMeta } from '@/lib/site'

import { createAppRouter } from './router'

export const ROUTES = [...NAV.map((item) => item.to), '/404']

export { pageMeta }

export const render = async (url: string) => {
  const router = createAppRouter(createMemoryHistory({ initialEntries: [url] }))
  await router.load()
  const { matches } = router.state
  const notFound =
    matches.length < 2 || matches.some((match) => match.status === 'notFound' || match._notFound === true)
  return { html: renderToString(<RouterProvider router={router} />), status: notFound ? 404 : 200 }
}
