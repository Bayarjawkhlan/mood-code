import type { ReactNode } from 'react'
import { Link } from '@tanstack/react-router'
import { downloadsFor } from '@/lib/releases'
import { useLatestRelease } from '@/lib/use-latest-release'
import { DownloadIcon } from 'lucide-react'

const AppleMark = ({ className }: { className?: string }) => (
  <svg viewBox='0 0 24 24' fill='currentColor' aria-hidden='true' className={className}>
    <path d='M16.37 12.62c-.02-2.33 1.9-3.45 1.99-3.5-1.08-1.59-2.77-1.8-3.37-1.83-1.43-.15-2.8.85-3.53.85-.73 0-1.85-.83-3.04-.8-1.56.02-3 .91-3.8 2.31-1.62 2.82-.41 6.99 1.17 9.28.77 1.12 1.69 2.38 2.9 2.33 1.16-.05 1.6-.75 3.01-.75 1.4 0 1.8.75 3.03.73 1.25-.02 2.04-1.14 2.81-2.26.88-1.3 1.25-2.55 1.27-2.62-.03-.01-2.43-.93-2.44-3.74ZM14.07 5.78c.64-.78 1.07-1.86.95-2.93-.92.04-2.03.61-2.69 1.39-.59.68-1.11 1.78-.97 2.83 1.03.08 2.07-.52 2.71-1.29Z' />
  </svg>
)

const Target = ({ url, className, children }: { url: string | undefined; className: string; children: ReactNode }) =>
  url ? (
    <a href={url} className={className}>
      {children}
    </a>
  ) : (
    <Link to='/download' className={className}>
      {children}
    </Link>
  )

export const DownloadRow = ({ align = 'center' }: { align?: 'center' | 'start' }) => {
  const state = useLatestRelease()
  const mac = state.kind === 'ready' ? downloadsFor(state.release, 'macos') : []
  const appleSilicon = mac.find((item) => item.label === 'Apple silicon')?.url
  const intel = mac.find((item) => item.label === 'Intel')?.url

  return (
    <div className={`flex flex-col gap-4 ${align === 'center' ? 'items-center' : 'items-start'}`}>
      <div className='flex w-full flex-col gap-3 sm:w-auto sm:flex-row'>
        <Target url={appleSilicon} className='btn-primary h-12 px-6 text-[15px]'>
          <AppleMark className='size-4' />
          Download for Mac
          <span className='font-normal text-black/60'>Apple silicon</span>
        </Target>
        <Target url={intel} className='btn-secondary h-12 px-6 text-[15px] max-sm:hidden'>
          <DownloadIcon className='size-4' aria-hidden='true' />
          Download for Intel Mac
        </Target>
      </div>
      <p
        className={`flex flex-wrap items-center gap-x-2 text-sm text-muted-foreground ${align === 'center' ? 'w-full justify-center' : ''}`}
      >
        <Link to='/download' className='inline-flex min-h-11 items-center hover:text-white'>
          Windows and Linux builds
        </Link>
        <span aria-hidden='true' className='hidden sm:inline'>
          ·
        </span>
        <Link to='/mobile' className='inline-flex min-h-11 items-center gap-2 hover:text-white'>
          iPhone and Android app
          <span className='rounded-full bg-lime px-2 py-0.5 text-[11px] font-semibold text-black'>Coming soon</span>
        </Link>
      </p>
    </div>
  )
}
