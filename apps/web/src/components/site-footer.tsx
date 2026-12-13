import { Link } from '@tanstack/react-router'
import { MoodMark } from '@/components/mood-mark'
import { REPO_URL } from '@/lib/site'

const LINK = 'flex min-h-11 items-center text-[13px] text-muted-foreground transition-colors hover:text-foreground'

export const SiteFooter = () => (
  <footer className='border-t'>
    <div className='wrap flex flex-col gap-4 py-8 md:flex-row md:items-center md:justify-between'>
      <div className='flex flex-col gap-2 md:flex-row md:items-center md:gap-7'>
        <Link to='/' className='flex min-h-11 w-fit items-center gap-2 text-[14px] font-semibold text-foreground'>
          <MoodMark className='h-[15px] w-auto' />
          Mood Code
        </Link>
        <nav aria-label='Footer'>
          <ul className='flex flex-wrap gap-x-5'>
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
              <Link to='/privacy' className={LINK}>
                Privacy
              </Link>
            </li>
            <li>
              <Link to='/licenses' className={LINK}>
                Licenses
              </Link>
            </li>
            <li>
              <a href={REPO_URL} className={LINK}>
                GitHub
              </a>
            </li>
          </ul>
        </nav>
      </div>
      <p className='font-mono text-[11px] text-dim'>No account · No relay · No telemetry</p>
    </div>
    <p className='wrap pb-8 text-xs text-dim'>
      Claude, Codex, OpenCode, Gemini, Cursor and the other agents named here are trademarks of their owners.
    </p>
  </footer>
)
