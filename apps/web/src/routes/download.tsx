import { useSyncExternalStore } from 'react'
import { Link, createFileRoute } from '@tanstack/react-router'
import { PLATFORMS, detectPlatform, downloadsFor, formatSize } from '@/lib/releases'
import type { Platform } from '@/lib/releases'
import { RELEASES_URL, REPO_URL } from '@/lib/site'
import { useLatestRelease } from '@/lib/use-latest-release'
import type { ReleaseState } from '@/lib/use-latest-release'
import { DownloadIcon, ExternalLinkIcon } from 'lucide-react'

const noSubscribe = () => () => {}

const formatDate = (iso: string) => {
  const date = new Date(iso)
  return Number.isNaN(date.getTime())
    ? ''
    : date.toLocaleDateString('en', { year: 'numeric', month: 'long', day: 'numeric' })
}

const PlatformCard = ({
  platform,
  label,
  state,
  current
}: {
  platform: Platform
  label: string
  state: ReleaseState
  current: boolean
}) => {
  const downloads = state.kind === 'ready' ? downloadsFor(state.release, platform) : []
  return (
    <li
      className={`flex flex-col rounded-3xl border bg-surface p-6 ${current ? 'border-orange ring-1 ring-orange/40' : ''}`}
      aria-current={current ? 'true' : undefined}
    >
      <div className='flex items-center justify-between gap-3'>
        <h2 className='text-lg font-semibold text-white'>{label}</h2>
        {current ? <span className='font-mono text-xs text-blue'>Your system</span> : null}
      </div>
      <div className='mt-5 flex flex-1 flex-col gap-2'>
        {state.kind === 'loading' ? (
          <>
            <span className='h-11 animate-pulse rounded-md bg-raised' />
            <span className='h-11 animate-pulse rounded-md bg-raised/60' />
          </>
        ) : null}
        {state.kind === 'ready' && downloads.length === 0 ? (
          <p className='text-sm text-muted-foreground'>No {label} build in this release.</p>
        ) : null}
        {downloads.map((download, index) => (
          <a
            key={download.url}
            href={download.url}
            className={`${index === 0 && current ? 'btn-primary' : 'btn-secondary'} justify-between`}
          >
            <span className='flex items-center gap-2'>
              <DownloadIcon className='size-4' aria-hidden='true' />
              {download.label}
            </span>
            <span className='font-mono text-xs opacity-70'>{formatSize(download.size)}</span>
          </a>
        ))}
      </div>
    </li>
  )
}

const DownloadPage = () => {
  const state = useLatestRelease()
  // null on the server and during hydration, so the prerendered HTML matches.
  const current = useSyncExternalStore(noSubscribe, detectPlatform, () => null)

  const ordered = [
    ...PLATFORMS.filter((platform) => platform.id === current),
    ...PLATFORMS.filter((platform) => platform.id !== current)
  ]

  return (
    <section className='flex min-h-svh flex-col justify-center pt-28 pb-12 md:pt-32 md:pb-16'>
      <div className='wrap'>
        <div className='max-w-2xl'>
          <p className='enter font-mono text-sm font-medium text-orange'>Download</p>
          <h1
            className='mt-4 enter text-5xl font-semibold tracking-[-0.045em] text-white md:text-7xl'
            style={{ animationDelay: '60ms' }}
          >
            Download the Mood Code desktop app
          </h1>
          <p
            className='mt-5 enter text-lg text-muted-foreground'
            style={{ animationDelay: '120ms' }}
            aria-live='polite'
          >
            {state.kind === 'ready' ? (
              <>
                Version <span className='font-mono text-white'>{state.release.tag}</span>
                {state.release.publishedAt ? `, released ${formatDate(state.release.publishedAt)}.` : '.'} Every file
                comes from the{' '}
                <a href={state.release.url} className='text-link'>
                  GitHub release
                </a>
                .
              </>
            ) : state.kind === 'none' ? (
              'There is no published release yet.'
            ) : (
              'Checking GitHub for the latest release.'
            )}
          </p>
        </div>

        {state.kind === 'none' ? (
          <div className='mt-10 rounded-3xl border bg-surface p-6 md:p-8'>
            <h2 className='text-lg font-semibold text-white'>No desktop app release yet</h2>
            <p className='mt-3 max-w-2xl text-muted-foreground'>
              Builds for macOS, Windows and Linux will appear on the GitHub releases page. Until then you can build Mood
              Code from source: it needs Node 24, pnpm, Rust and a signed-in Claude Code or Codex CLI.
            </p>
            <div className='mt-6 flex flex-col gap-3 sm:flex-row'>
              <a href={RELEASES_URL} className='btn-primary'>
                See GitHub releases
                <ExternalLinkIcon className='size-4' aria-hidden='true' />
              </a>
              <a href={`${REPO_URL}#run-it`} className='btn-secondary'>
                Read the build steps
              </a>
            </div>
          </div>
        ) : (
          <ul className='mt-12 grid gap-4 md:grid-cols-3'>
            {ordered.map((platform) => (
              <PlatformCard
                key={platform.id}
                platform={platform.id}
                label={platform.label}
                state={state}
                current={platform.id === current}
              />
            ))}
          </ul>
        )}

        <div className='mt-12 grid gap-8 text-sm text-muted-foreground md:grid-cols-2 md:gap-x-6'>
          <div>
            <h2 className='text-lg font-semibold text-white'>Before you download</h2>
            <p className='mt-2 max-w-xl'>
              Mood Code runs the agent CLIs on your computer. Install Claude Code or Codex and sign in once in a
              terminal; Mood Code picks them up from there.
            </p>
          </div>
          <div>
            <h2 className='text-lg font-semibold text-white'>Which Mac download?</h2>
            <p className='mt-2 max-w-xl'>
              Apple silicon is for Macs with an M-series chip. Intel is for older Macs. Check under Apple menu, About
              This Mac. The phone app is{' '}
              <Link to='/mobile' className='text-link'>
                coming later
              </Link>
              .
            </p>
          </div>
        </div>
      </div>
    </section>
  )
}

export const Route = createFileRoute('/download')({ component: DownloadPage })
