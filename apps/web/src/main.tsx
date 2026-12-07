import '@/styles/globals.css'

import { RouterProvider } from '@tanstack/react-router'
import { StrictMode } from 'react'
import { createRoot, hydrateRoot } from 'react-dom/client'

import { createAppRouter } from './router'

const router = createAppRouter()

const root = document.getElementById('root')
if (!root) throw new Error('Missing #root element')

const app = (
  <StrictMode>
    <RouterProvider router={router} />
  </StrictMode>
)

// Prerendered pages hydrate; the route's lazy chunk has to load first or the first render would not match the HTML.
// `router.ssr` makes the router skip the extra Suspense boundary it only adds to client-rendered apps, as the
// server render does (TanStack Start sets it the same way when it hydrates).
void router.load().then(() => {
  if (root.firstElementChild) {
    router.ssr = { manifest: undefined }
    hydrateRoot(root, app)
  } else {
    createRoot(root).render(app)
  }
})
