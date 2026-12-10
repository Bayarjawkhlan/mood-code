import { Link } from '@tanstack/react-router'
import { GithubMark } from '@/components/github-mark'
import { REPO_URL } from '@/lib/site'

const LINK = 'flex min-h-11 items-center gap-2 text-sm text-muted-foreground transition-colors hover:text-white'

export const SiteFooter = () => (
  <footer className='border-t border-white/8'>
    <div className='wrap flex flex-col gap-4 py-8 md:flex-row md:items-center md:justify-between'>
      <Link to='/' className='flex min-h-11 w-fit items-center gap-2.5 font-semibold text-white'>
        <img src='/favicon.svg' alt='' width={24} height={24} className='size-6' />
        Mood Code
      </Link>
      <nav aria-label='Footer'>
        <ul className='flex flex-wrap gap-x-6'>
          <li>
            <Link to='/' hash='features' className={LINK}>
              Features
            </Link>
          </li>
          <li>
            <Link to='/download' className={LINK}>
              Download
            </Link>
          </li>
          <li>
            <Link to='/mobile' className={LINK}>
              Mobile
            </Link>
          </li>
          <li>
            <a href={REPO_URL} className={LINK}>
              <GithubMark className='size-4' />
              GitHub
            </a>
          </li>
          <li>
            <Link to='/privacy' className={LINK}>
              Privacy
            </Link>
          </li>
          <li>
            <Link to='/licenses' className={LINK}>
              Licenses
            </Link>
          </li>
        </ul>
      </nav>
    </div>
    <p className='wrap pb-8 text-xs text-muted-foreground'>
      Claude, Codex, OpenCode, Gemini and Muse Code are trademarks of their owners.
    </p>
  </footer>
)
