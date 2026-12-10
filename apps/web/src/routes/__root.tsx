import { useEffect } from 'react'
import { Link, Outlet, createRootRoute, useRouterState } from '@tanstack/react-router'
import { FinalCta } from '@/components/final-cta'
import { SiteFooter } from '@/components/site-footer'
import { SiteHeader } from '@/components/site-header'
import { pageMeta } from '@/lib/site'

const SCREEN_PAGES = new Set(['/', '/download', '/mobile'])

const RootLayout = () => {
  const pathname = useRouterState({ select: (state) => state.location.pathname })

  useEffect(() => {
    document.title = pageMeta(pathname).title
  }, [pathname])

  return (
    <>
      <a
        href='#main'
        className='sr-only z-50 rounded-md bg-white px-4 py-2 text-black focus:not-sr-only focus:fixed focus:top-2 focus:left-2'
      >
        Skip to content
      </a>
      <SiteHeader />
      <main id='main' className={SCREEN_PAGES.has(pathname) ? 'flex-1' : 'flex-1 pt-16'}>
        <Outlet />
      </main>
      <SiteFooter close={pathname === '/' ? <FinalCta /> : null} />
    </>
  )
}

const NotFound = () => (
  <section className='wrap flex min-h-[60svh] flex-col items-start justify-center gap-4 py-24'>
    <p className='eyebrow'>404</p>
    <h1 className='text-5xl font-semibold tracking-[-0.045em] text-white'>This page does not exist</h1>
    <p className='text-muted-foreground'>The link may be old, or the address has a typo.</p>
    <Link to='/' className='mt-2 btn-secondary'>
      Go to the home page
    </Link>
  </section>
)

export const Route = createRootRoute({ component: RootLayout, notFoundComponent: NotFound })
