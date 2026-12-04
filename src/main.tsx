import '@/styles/globals.css'

import { createRouter, RouterProvider } from '@tanstack/react-router'
import { LucideProvider } from 'lucide-react'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'

import { TooltipProvider } from '@/components/ui/tooltip'
import { hydrate } from '@/lib/persist'

import { routeTree } from './routeTree.gen'

const router = createRouter({ routeTree, defaultPreload: 'intent' })

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router
  }
}

const root = document.getElementById('root')
if (!root) throw new Error('Missing #root element')

// State loads before the first render so persisted sessions never flash.
void hydrate().then(() => {
  createRoot(root).render(
    <StrictMode>
      <LucideProvider strokeWidth={1.5}>
        <TooltipProvider>
          <RouterProvider router={router} />
        </TooltipProvider>
      </LucideProvider>
    </StrictMode>
  )
})
