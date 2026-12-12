import { Link } from '@tanstack/react-router'
import { MoodMark } from '@/components/mood-mark'
import { REPO_URL } from '@/lib/site'
import { DownloadIcon } from 'lucide-react'

const SECTIONS = [
  { hash: 'features', label: 'Features' },
  { hash: 'phone', label: 'Phone' },
  { hash: 'compare', label: 'Compare' },
  { hash: 'faq', label: 'FAQ' },
  { hash: 'download', label: 'Download' }
] as const

const ITEM =
  'flex min-h-11 items-center px-2.5 text-[13px] text-muted-foreground transition-colors hover:text-foreground'

export const SiteHeader = () => (
  <header className='sticky top-0 z-30 border-b bg-background'>
    <div className='wrap flex h-14 items-center justify-between gap-6'>
      <div className='flex items-center gap-6'>
        <Link to='/' className='flex min-h-11 items-center gap-2 text-[14px] font-semibold text-foreground'>
          <MoodMark className='h-[15px] w-auto' />
          Mood Code
        </Link>
        <nav aria-label='Sections' className='max-md:hidden'>
          <ul className='flex items-center'>
            {SECTIONS.map((section) => (
              <li key={section.hash}>
                <Link to='/' hash={section.hash} className={ITEM}>
                  {section.label}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
      </div>
      <div className='flex items-center gap-2'>
        <a href={REPO_URL} className={`${ITEM} max-sm:hidden`}>
          GitHub
        </a>
        <Link to='/download' className='btn-ink min-h-9 px-3 text-[13px]'>
          <DownloadIcon className='size-3.5' aria-hidden='true' />
          Download
        </Link>
      </div>
    </div>
  </header>
)
