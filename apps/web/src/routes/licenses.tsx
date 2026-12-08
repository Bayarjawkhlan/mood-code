import { useDeferredValue, useMemo, useState } from 'react'
import { createFileRoute } from '@tanstack/react-router'
import data from '@/data/licenses.json'
import { SearchIcon } from 'lucide-react'

type Ecosystem = 'npm' | 'cargo'
type Entry = { name: string; versions: Array<string>; license: string; url: string; ecosystem: Ecosystem }

const PACKAGES = data.packages as ReadonlyArray<Entry>

const ECOSYSTEM_LABEL: Record<Ecosystem, string> = { npm: 'npm', cargo: 'crate' }

const groupByLicense = (entries: ReadonlyArray<Entry>) => {
  const groups = new Map<string, Array<Entry>>()
  for (const entry of entries) groups.set(entry.license, [...(groups.get(entry.license) ?? []), entry])
  return [...groups.entries()].sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]))
}

const slug = (license: string) => `license-${license.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`

const Licenses = () => {
  const [query, setQuery] = useState('')
  const deferred = useDeferredValue(query.trim().toLowerCase())

  const groups = useMemo(() => {
    const matches = deferred
      ? PACKAGES.filter(
          (entry) => entry.name.toLowerCase().includes(deferred) || entry.license.toLowerCase().includes(deferred)
        )
      : PACKAGES
    return groupByLicense(matches)
  }, [deferred])

  const shown = groups.reduce((total, [, entries]) => total + entries.length, 0)
  const npmCount = PACKAGES.filter((entry) => entry.ecosystem === 'npm').length

  return (
    <section className='wrap py-16 md:py-24'>
      <div className='max-w-3xl'>
        <p className='enter font-mono text-sm font-medium text-orange'>Open source licenses</p>
        <h1
          className='mt-4 enter text-5xl font-semibold tracking-[-0.045em] text-white md:text-6xl'
          style={{ animationDelay: '60ms' }}
        >
          Open source licenses
        </h1>
        <p className='mt-5 enter text-lg text-muted-foreground' style={{ animationDelay: '120ms' }}>
          Mood Code is built on {PACKAGES.length.toLocaleString('en')} open source packages: {npmCount} from npm and{' '}
          {PACKAGES.length - npmCount} Rust crates. Thank you to everyone who maintains them.
        </p>
      </div>

      <div className='sticky top-16 z-10 -mx-5 mt-10 border-b bg-background px-5 py-4 sm:-mx-8 sm:px-8'>
        <div className='flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between'>
          <label className='flex min-h-11 w-full items-center gap-2 rounded-md border bg-surface px-3 focus-within:border-ring sm:max-w-sm'>
            <SearchIcon className='size-4 shrink-0 text-muted-foreground' aria-hidden='true' />
            <span className='sr-only'>Filter packages</span>
            <input
              type='search'
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder='Filter by package or license'
              className='w-full bg-transparent text-sm text-white outline-none placeholder:text-muted-foreground'
              autoComplete='off'
              spellCheck={false}
            />
          </label>
          <p className='text-sm text-muted-foreground' aria-live='polite'>
            {shown === PACKAGES.length ? `${shown} packages` : `${shown} of ${PACKAGES.length} packages`},{' '}
            {groups.length} {groups.length === 1 ? 'license' : 'licenses'}
          </p>
        </div>
      </div>

      {groups.length === 0 ? (
        <p className='mt-10 text-muted-foreground'>No package or license matches “{query.trim()}”.</p>
      ) : null}

      <div className='mt-8 flex flex-col gap-10'>
        {groups.map(([license, entries]) => (
          <section key={license} aria-labelledby={slug(license)}>
            <h2 id={slug(license)} className='flex items-baseline gap-3 border-b pb-3'>
              <span className='font-mono text-sm break-all text-white'>{license}</span>
              <span className='shrink-0 text-xs text-muted-foreground'>{entries.length}</span>
            </h2>
            <ul className='grid grid-cols-1 gap-x-8 sm:grid-cols-2 lg:grid-cols-3'>
              {entries.map((entry) => (
                <li key={`${entry.ecosystem}:${entry.name}`} className='border-b border-white/10'>
                  <a
                    href={entry.url}
                    className='group flex min-h-11 items-baseline justify-between gap-3 py-2.5 text-sm'
                    rel='noopener'
                  >
                    <span className='truncate text-white group-hover:text-blue'>{entry.name}</span>
                    <span className='shrink-0 font-mono text-xs text-muted-foreground'>
                      {ECOSYSTEM_LABEL[entry.ecosystem]} {entry.versions.join(', ')}
                    </span>
                  </a>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </section>
  )
}

export const Route = createFileRoute('/licenses')({ component: Licenses })
