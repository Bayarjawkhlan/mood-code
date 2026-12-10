import { Link } from '@tanstack/react-router'
import { GithubMark } from '@/components/github-mark'
import { REPO_URL } from '@/lib/site'
import { DownloadIcon, LayoutGridIcon, SmartphoneIcon } from 'lucide-react'

const ITEM =
  'flex size-11 items-center justify-center gap-2 rounded-full text-[15px] font-medium text-muted-foreground transition-colors hover:text-white max-md:glass max-md:text-white md:w-auto md:px-4 md:hover:bg-white/6 aria-[current=page]:glass aria-[current=page]:text-white'

export const SiteHeader = () => (
  <header className='fixed inset-x-0 top-[14px] z-30 px-3 sm:px-[var(--gut)]'>
    <div className='mx-auto flex h-14 max-w-[1100px] glass items-center justify-between gap-4 rounded-full bg-black/55 py-1.5 pr-1.5 pl-4 backdrop-blur-xl'>
      <Link to='/' className='flex min-h-11 items-center gap-2.5 rounded-full font-semibold text-white'>
        <img src='/favicon.svg' alt='' width={28} height={28} className='size-7' />
        <span className='max-[400px]:sr-only'>Mood Code</span>
      </Link>
      <nav aria-label='Main'>
        <ul className='flex items-center gap-1.5 md:gap-1'>
          <li>
            <Link to='/' hash='features' activeOptions={{ includeHash: true }} className={ITEM}>
              <LayoutGridIcon className='size-4' aria-hidden='true' />
              <span className='max-md:sr-only'>Features</span>
            </Link>
          </li>
          <li>
            <Link to='/mobile' className={ITEM}>
              <SmartphoneIcon className='size-4' aria-hidden='true' />
              <span className='max-md:sr-only'>Mobile</span>
            </Link>
          </li>
          <li>
            <a href={REPO_URL} className={ITEM}>
              <GithubMark className='size-4' />
              <span className='max-md:sr-only'>GitHub</span>
            </a>
          </li>
          <li>
            <Link to='/download' className='btn-primary size-11 gap-2 rounded-full p-0 text-[15px] md:w-auto md:px-5'>
              <DownloadIcon className='size-4' aria-hidden='true' />
              <span className='max-md:sr-only'>Download</span>
            </Link>
          </li>
        </ul>
      </nav>
    </div>
  </header>
)
