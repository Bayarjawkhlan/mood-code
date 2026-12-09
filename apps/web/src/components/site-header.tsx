import { useState } from 'react'
import { Link, useRouterState } from '@tanstack/react-router'
import { GithubMark } from '@/components/github-mark'
import { HEADER_LINKS, REPO_URL } from '@/lib/site'
import { MenuIcon, XIcon } from 'lucide-react'

export const SiteHeader = () => {
  const pathname = useRouterState({ select: (state) => state.location.pathname })
  // Keyed to the path, so navigating closes the menu.
  const [openOn, setOpenOn] = useState<string | null>(null)
  const open = openOn === pathname

  return (
    <header className='nav fixed inset-x-0 top-0 z-30 border-b border-white/10 bg-black'>
      <div className='wrap flex h-16 items-center justify-between gap-6'>
        <Link to='/' className='flex min-h-11 items-center gap-2.5 rounded-md font-semibold text-white'>
          <img src='/favicon.svg' alt='' width={28} height={28} className='size-7' />
          Mood Code
        </Link>
        <nav aria-label='Main' className='hidden items-center gap-1 md:flex'>
          {HEADER_LINKS.map((item) => (
            <Link
              key={item.label}
              to={item.to}
              hash={item.hash}
              className='flex min-h-11 items-center rounded-md px-3 text-sm text-muted-foreground transition-colors hover:text-white'
            >
              {item.label}
            </Link>
          ))}
        </nav>
        <div className='hidden items-center gap-2 md:flex'>
          <a
            href={REPO_URL}
            className='flex size-11 items-center justify-center rounded-full text-muted-foreground transition-colors hover:text-white'
            aria-label='Mood Code on GitHub'
          >
            <GithubMark className='size-5' />
          </a>
          <Link to='/download' className='btn-primary min-h-10 px-4'>
            Download
          </Link>
        </div>
        <button
          type='button'
          className='-mr-2 flex size-11 items-center justify-center rounded-md text-white md:hidden'
          aria-expanded={open}
          aria-controls='mobile-menu'
          aria-label={open ? 'Close menu' : 'Open menu'}
          onClick={() => setOpenOn(open ? null : pathname)}
        >
          {open ? <XIcon className='size-6' /> : <MenuIcon className='size-6' />}
        </button>
      </div>
      {open ? (
        <nav
          id='mobile-menu'
          aria-label='Main'
          className='fixed inset-x-0 top-16 bottom-0 z-30 flex flex-col overflow-y-auto bg-black md:hidden'
        >
          <ul className='wrap flex flex-col py-4'>
            {HEADER_LINKS.map((item) => (
              <li key={item.label}>
                <Link
                  to={item.to}
                  hash={item.hash}
                  className='flex min-h-16 items-center border-b border-white/10 text-2xl font-semibold tracking-tight text-white'
                  onClick={() => setOpenOn(null)}
                >
                  {item.label}
                </Link>
              </li>
            ))}
            <li>
              <a
                href={REPO_URL}
                className='flex min-h-16 items-center gap-3 border-b border-white/10 text-2xl font-semibold tracking-tight text-white'
              >
                GitHub
              </a>
            </li>
          </ul>
          <div className='wrap mt-auto pb-8'>
            <Link to='/download' className='btn-primary h-12 w-full text-base' onClick={() => setOpenOn(null)}>
              Download Mood Code
            </Link>
          </div>
        </nav>
      ) : null}
    </header>
  )
}
