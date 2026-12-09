import type { ReactNode } from 'react'
import { Link } from '@tanstack/react-router'
import { GithubMark } from '@/components/github-mark'
import { REPO_URL } from '@/lib/site'

const LINK = 'flex min-h-11 items-center text-sm text-muted-foreground transition-colors hover:text-white'

export const SiteFooter = ({ close }: { close: ReactNode }) => (
  <footer className={close ? 'closing flex flex-col lg:min-h-svh' : 'border-t border-white/10'}>
    {close}
    <div className={`wrap grid gap-10 py-14 md:grid-cols-12 md:gap-x-6 ${close ? 'border-t border-white/10' : ''}`}>
      <div className='flex flex-col gap-3 md:col-span-6'>
        <Link to='/' className='flex w-fit items-center gap-2.5 font-semibold text-white'>
          <img src='/favicon.svg' alt='' width={28} height={28} className='size-7' />
          Mood Code
        </Link>
        <p className='max-w-xs text-sm text-muted-foreground'>
          Agent threads, a code editor and a terminal in one desktop window. Free and open source.
        </p>
      </div>
      <nav aria-label='Product' className='flex flex-col md:col-span-3'>
        <p className='mb-1 eyebrow'>Product</p>
        <Link to='/' hash='features' className={LINK}>
          Features
        </Link>
        <Link to='/download' className={LINK}>
          Download
        </Link>
        <Link to='/mobile' className={LINK}>
          Mobile
        </Link>
      </nav>
      <nav aria-label='Project' className='flex flex-col md:col-span-3'>
        <p className='mb-1 eyebrow'>Project</p>
        <a href={REPO_URL} className={`${LINK} gap-2`}>
          <GithubMark className='size-4' />
          GitHub
        </a>
        <Link to='/privacy' className={LINK}>
          Privacy
        </Link>
        <Link to='/licenses' className={LINK}>
          Licenses
        </Link>
      </nav>
    </div>
    <div className='wrap'>
      <p className='border-t border-white/10 py-6 text-xs text-muted-foreground'>
        Claude, Codex, OpenCode, Gemini and Muse Code are trademarks of their owners.
      </p>
    </div>
  </footer>
)
