import { useDeferredValue, useMemo, useState } from 'react'
import { createFileRoute } from '@tanstack/react-router'
import data from '@/data/licenses.json'
import { SearchIcon } from 'lucide-react'

type Ecosystem = 'npm' | 'cargo' | 'schema' | 'tool'
type Entry = { name: string; versions: Array<string>; license: string; url: string; ecosystem: Ecosystem }

const PACKAGES = data.packages as ReadonlyArray<Entry>

const ECOSYSTEM_LABEL: Record<Ecosystem, string> = {
  npm: 'npm',
  cargo: 'crate',
  schema: 'schemas',
  tool: 'plugin tool'
}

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
  const crateCount = PACKAGES.filter((entry) => entry.ecosystem === 'cargo').length
  const schemaCount = PACKAGES.filter((entry) => entry.ecosystem === 'schema').length
  const toolCount = PACKAGES.filter((entry) => entry.ecosystem === 'tool').length

  return (
    <section className='py-16 md:py-24'>
      <div className='wrap'>
        <div className='max-w-3xl'>
          <p className='enter font-mono text-sm font-medium text-orange'>Licenses</p>
          <h1
            className='mt-4 enter text-5xl font-semibold tracking-[-0.045em] text-white md:text-6xl'
            style={{ animationDelay: '60ms' }}
          >
            Open source licenses in the Mood Code app
          </h1>
          <p className='mt-5 enter text-lg text-muted-foreground' style={{ animationDelay: '120ms' }}>
            Mood Code is built on {PACKAGES.length.toLocaleString('en')} open source packages: {npmCount} from npm,{' '}
            {crateCount} Rust crates, the JSON Schemas of {schemaCount} projects and {toolCount} tools its language
            plugins install. Thank you to everyone who maintains them.
          </p>
        </div>

        <div className='sticky top-16 z-10 mt-10 border-b bg-background py-4'>
          <div className='flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between'>
            <label className='relative block w-full sm:max-w-sm'>
              <SearchIcon
                className='pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground'
                aria-hidden='true'
              />
              <span className='sr-only'>Filter packages</span>
              <input
                type='search'
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder='Filter by package or license'
                className='min-h-11 w-full rounded-md border bg-surface pr-3 pl-9 text-sm text-white placeholder:text-muted-foreground focus-visible:border-ring'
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
              <div className='flex items-baseline justify-between gap-3 border-b pb-3'>
                <h2 id={slug(license)} className='font-mono text-sm break-all text-white'>
                  {license}
                </h2>
                <span className='shrink-0 text-xs text-muted-foreground'>
                  {entries.length} {entries.length === 1 ? 'package' : 'packages'}
                </span>
              </div>
              <ul className='grid grid-cols-1 gap-x-8 sm:grid-cols-2 lg:grid-cols-3'>
                {entries.map((entry) => (
                  <li key={`${entry.ecosystem}:${entry.name}`} className='border-b border-white/10'>
                    <a
                      href={entry.url}
                      className='group flex min-h-11 items-baseline justify-between gap-3 py-2.5 text-sm'
                      rel='noopener'
                    >
                      <span className='min-w-0 [overflow-wrap:anywhere] text-white group-hover:text-blue'>
                        {entry.name}
                      </span>
                      <span className='max-w-[45%] shrink-0 text-right font-mono text-xs [overflow-wrap:anywhere] text-muted-foreground'>
                        {ECOSYSTEM_LABEL[entry.ecosystem]} {entry.versions.join(', ')}
                      </span>
                    </a>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      </div>
    </section>
  )
}

export const Route = createFileRoute('/licenses')({ component: Licenses })
