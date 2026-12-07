import { createRootRoute, Link, Outlet, useRouterState } from '@tanstack/react-router'
import { useEffect } from 'react'

import { SiteFooter } from '@/components/site-footer'
import { SiteHeader } from '@/components/site-header'
import { pageMeta } from '@/lib/site'

const RootLayout = () => {
  const pathname = useRouterState({ select: (state) => state.location.pathname })

  useEffect(() => {
    document.title = pageMeta(pathname).title
  }, [pathname])

  return (
    <div className="flex min-h-svh flex-col">
      <a
        href="#main"
        className="sr-only z-50 rounded-md bg-primary px-4 py-2 text-primary-foreground focus:not-sr-only focus:fixed focus:top-2 focus:left-2"
      >
        Skip to content
      </a>
      <SiteHeader />
      <main id="main" className="flex-1">
        <Outlet />
      </main>
      <SiteFooter />
    </div>
  )
}

const NotFound = () => (
  <section className="wrap flex min-h-[60svh] flex-col items-start justify-center gap-4 py-24">
    <p className="eyebrow">404</p>
    <h1 className="text-3xl font-semibold tracking-tight text-primary">This page does not exist</h1>
    <p className="text-muted-foreground">The link may be old, or the address has a typo.</p>
    <Link to="/" className="btn-secondary mt-2">
      Go to the home page
    </Link>
  </section>
)

export const Route = createRootRoute({ component: RootLayout, notFoundComponent: NotFound })
