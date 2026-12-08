import { useState } from 'react'
import { Link, useRouterState } from '@tanstack/react-router'
import { NAV } from '@/lib/site'
import { MenuIcon, XIcon } from 'lucide-react'

export const SiteHeader = () => {
  const pathname = useRouterState({ select: (state) => state.location.pathname })
  // Keyed to the path, so navigating closes the menu.
  const [openOn, setOpenOn] = useState<string | null>(null)
  const open = openOn === pathname

  return (
    <header className='sticky top-0 z-30 border-b bg-background'>
      <div className='wrap flex h-14 items-center justify-between gap-6'>
        <Link to='/' className='-ml-1 flex min-h-11 items-center gap-2.5 rounded-md px-1 font-semibold text-primary'>
          <img src='/favicon.svg' alt='' width={28} height={28} className='size-7' />
          Mood Code
        </Link>
        <nav aria-label='Main' className='hidden items-center gap-1 md:flex'>
          {NAV.map((item) => (
            <Link
              key={item.to}
              to={item.to}
              className='flex min-h-11 items-center rounded-md px-3 text-sm text-muted-foreground transition-colors hover:text-primary data-[status=active]:text-primary'
              activeOptions={{ exact: true }}
            >
              {item.label}
            </Link>
          ))}
        </nav>
        <button
          type='button'
          className='-mr-2 flex size-11 items-center justify-center rounded-md text-primary md:hidden'
          aria-expanded={open}
          aria-controls='mobile-menu'
          aria-label={open ? 'Close menu' : 'Open menu'}
          onClick={() => setOpenOn(open ? null : pathname)}
        >
          {open ? <XIcon className='size-5' /> : <MenuIcon className='size-5' />}
        </button>
      </div>
      {open ? (
        <nav
          id='mobile-menu'
          aria-label='Main'
          className='fixed inset-x-0 top-14 bottom-0 z-30 overflow-y-auto border-t bg-background md:hidden'
        >
          <ul className='wrap flex flex-col py-4'>
            {NAV.map((item) => (
              <li key={item.to}>
                <Link
                  to={item.to}
                  className='flex min-h-14 items-center border-b text-lg text-muted-foreground data-[status=active]:text-primary'
                  activeOptions={{ exact: true }}
                  onClick={() => setOpenOn(null)}
                >
                  {item.label}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
      ) : null}
    </header>
  )
}
