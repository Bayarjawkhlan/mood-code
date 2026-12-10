import type { ReactNode } from 'react'
import { Link } from '@tanstack/react-router'
import { GithubMark } from '@/components/github-mark'
import { REPO_URL } from '@/lib/site'

const LINK = 'flex min-h-11 items-center text-sm text-muted-foreground transition-colors hover:text-white'

const CLOSING_GROUND =
  'bg-[radial-gradient(40%_45%_at_15%_40%,rgb(255_107_44/0.32),transparent),radial-gradient(40%_45%_at_85%_40%,rgb(59_130_255/0.32),transparent)]'

export const SiteFooter = ({ close }: { close: ReactNode }) => (
  <footer
    className={
      close ? `closing flex flex-col pb-18 lg:min-h-svh lg:pt-16 ${CLOSING_GROUND}` : 'border-t border-white/10'
    }
  >
    <div className='wrap flex flex-1 flex-col'>
      {close}
      <div className={close ? 'pt-10' : 'pt-14'}>
        <div className='grid gap-10 md:grid-cols-12 md:gap-x-6'>
          <div className='flex flex-col gap-3 md:col-span-6'>
            <Link to='/' className='flex min-h-11 w-fit items-center gap-2.5 font-semibold text-white'>
              <img src='/favicon.svg' alt='' width={28} height={28} className='size-7' />
              Mood Code
            </Link>
            <p className='max-w-xs text-sm text-muted-foreground'>
              Agent threads, a code editor and a terminal in one desktop window. Free and open source.
            </p>
          </div>
          <nav aria-label='Product' className='flex flex-col md:col-span-3'>
            <p className='flex min-h-11 items-center eyebrow'>Product</p>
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
            <p className='flex min-h-11 items-center eyebrow'>Project</p>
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
        <p className='py-8 text-xs text-muted-foreground'>
          Claude, Codex, OpenCode, Gemini and Muse Code are trademarks of their owners.
        </p>
      </div>
    </div>
  </footer>
)
