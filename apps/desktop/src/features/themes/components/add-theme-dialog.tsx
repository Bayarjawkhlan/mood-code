import { plural } from '@lingui/core/macro'
import { Trans, useLingui } from '@lingui/react/macro'
import { open as openFileDialog } from '@tauri-apps/plugin-dialog'
import { useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { formatCompact } from '@mood-code/numbers'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Spinner } from '@/components/ui/spinner'
import { Textarea } from '@/components/ui/textarea'
import { textOf } from '@/features/files/text'
import { i18n, useTranslate } from '@/lib/i18n'
import { ipc } from '@/lib/ipc'
import type { ThemeExtension } from '@/lib/ipc'
import { cn } from '@/lib/utils'
import { CheckIcon, DownloadIcon, PackageIcon, PlusIcon, SearchIcon } from 'lucide-react'
import { POPULAR_THEME_SEARCHES, SEARCH_DEBOUNCE_MS, THEME_SORTS } from '../constants'
import type { ThemeDraft, ThemeSortId } from '../types'
import { addThemes, themesFromPackage, themesFromText } from '../utils'

type AddThemeDialogProps = { open: boolean; onOpenChange: (open: boolean) => void }

export const AddThemeDialog = ({ open, onOpenChange }: AddThemeDialogProps) => (
  <Dialog open={open} onOpenChange={onOpenChange}>
    <DialogContent className='flex max-h-[90vh] flex-col gap-4 sm:max-w-2xl'>
      {open ? <AddTheme onClose={() => onOpenChange(false)} /> : null}
    </DialogContent>
  </Dialog>
)

type Search =
  | { kind: 'idle' }
  | { kind: 'loading' }
  | { kind: 'done'; results: Array<ThemeExtension> }
  | { kind: 'failed'; message: string }

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error))

const JSON_SAMPLE = '{\n  "name": "Aurora",\n  "type": "dark",\n  "colors": { … },\n  "tokenColors": [ … ]\n}'

const added = (drafts: ReadonlyArray<ThemeDraft>) => {
  addThemes(drafts)
  const names = drafts.map((draft) => draft.label)
  const [first = ''] = names
  const list = names.join(', ')
  const count = names.length
  toast.success(plural(count, { one: `Added ${first}`, other: `Added # themes: ${list}` }), {
    // The open dialog sets pointer-events: none on <body>, which the toaster inherits.
    className: 'pointer-events-auto'
  })
}

const AddTheme = ({ onClose }: { onClose: () => void }) => {
  const { t } = useLingui()
  const translate = useTranslate()
  const [query, setQuery] = useState('')
  const [sort, setSort] = useState<ThemeSortId>('downloadCount')
  const [settled, setSettled] = useState<{ key: string; search: Search } | null>(null)
  const [installing, setInstalling] = useState<string | null>(null)
  const [installed, setInstalled] = useState<ReadonlySet<string>>(new Set())
  const [json, setJson] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [isImporting, setIsImporting] = useState(false)
  // An install or import that finishes after the dialog closed must not add or switch themes.
  const isOpen = useRef(true)

  useEffect(() => {
    isOpen.current = true
    return () => {
      isOpen.current = false
    }
  }, [])

  const term = query.trim()
  const searchKey = `${sort}\n${term}`
  const search: Search = !term ? { kind: 'idle' } : settled?.key === searchKey ? settled.search : { kind: 'loading' }

  useEffect(() => {
    if (!term) return
    let cancelled = false
    const timer = setTimeout(() => {
      ipc
        .themesSearch(term, sort)
        .then((results) => {
          if (!cancelled) setSettled({ key: searchKey, search: { kind: 'done', results } })
        })
        .catch((reason: unknown) => {
          if (!cancelled) setSettled({ key: searchKey, search: { kind: 'failed', message: errorText(reason) } })
        })
    }, SEARCH_DEBOUNCE_MS)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [term, sort, searchKey])

  const handleInstall = async (extension: ThemeExtension) => {
    setInstalling(extension.id)
    setError(null)
    try {
      const pkg = await ipc.themesInstall(extension.namespace, extension.name)
      if (!isOpen.current) return
      const { drafts, failures } = themesFromPackage(pkg)
      if (drafts.length > 0) {
        added(drafts)
        setInstalled((previous) => new Set(previous).add(extension.id))
      }
      if (failures.length > 0) {
        const { displayName } = extension
        const failed = failures.join('; ')
        setError(t`${displayName}: could not read ${failed}`)
      }
    } catch (reason) {
      const { displayName } = extension
      const detail = errorText(reason)
      setError(t`${displayName}: ${detail}`)
    } finally {
      setInstalling(null)
    }
  }

  const handleImport = async (text: string) => {
    setIsImporting(true)
    setError(null)
    try {
      const source = text.trim()
      const body = /^https:\/\//i.test(source) ? await ipc.themesFetchUrl(source) : source
      const drafts = await themesFromText(body)
      if (!isOpen.current) return
      added(drafts)
      onClose()
    } catch (reason) {
      setError(errorText(reason))
    } finally {
      setIsImporting(false)
    }
  }

  const handleChooseFile = async () => {
    const path = await openFileDialog({ multiple: false, filters: [{ name: t`Theme`, extensions: ['json', 'jsonc'] }] })
    if (typeof path !== 'string') return
    try {
      await handleImport(textOf(await ipc.readFile(path)).text)
    } catch (reason) {
      setError(errorText(reason))
    }
  }

  return (
    <>
      <DialogHeader>
        <DialogTitle>
          <Trans>Add a theme</Trans>
        </DialogTitle>
        <DialogDescription className='sr-only'>
          <Trans>Search Open VSX for a VS Code colour theme, or import a theme file, JSON or link.</Trans>
        </DialogDescription>
      </DialogHeader>
      <div className='flex min-h-0 flex-col gap-4 overflow-y-auto'>
        <section className='flex flex-col gap-2'>
          <div>
            <h3 className='text-[13px] font-medium'>
              <Trans>Search community themes</Trans>
            </h3>
            <p className='text-xs text-muted-foreground'>
              <Trans>Find open-source VS Code themes on Open VSX.</Trans>
            </p>
          </div>
          <div className='relative'>
            <SearchIcon className='pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground' />
            <Input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder={t`Search themes…`}
              aria-label={t`Search Open VSX themes`}
              spellCheck={false}
              autoFocus
              className='pl-8 md:text-[13px]'
            />
          </div>
          <div className='flex items-center gap-1 text-xs'>
            <span className='mr-1 text-muted-foreground'>
              <Trans>Popular</Trans>
            </span>
            {POPULAR_THEME_SEARCHES.map((name) => (
              <Button key={name} variant='ghost' size='xs' onClick={() => setQuery(name)} className='text-xs'>
                {name}
              </Button>
            ))}
            {search.kind !== 'idle' ? (
              <div className='ml-auto flex items-center gap-2'>
                <span className='text-muted-foreground'>
                  <Trans>Sort</Trans>
                </span>
                <Select value={sort} onValueChange={(value) => setSort(value as ThemeSortId)}>
                  <SelectTrigger size='sm' className='w-40 text-xs' aria-label={t`Sort`}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent position='popper' align='end'>
                    <SelectGroup>
                      {THEME_SORTS.map((option) => (
                        <SelectItem key={option.id} value={option.id} className='text-xs'>
                          {translate(option.label)}
                        </SelectItem>
                      ))}
                    </SelectGroup>
                  </SelectContent>
                </Select>
              </div>
            ) : null}
          </div>
          <SearchResults
            search={search}
            installing={installing}
            installed={installed}
            onInstall={(extension) => void handleInstall(extension)}
          />
        </section>
        <div className='flex items-center gap-3 text-[11px] tracking-wide text-muted-foreground uppercase'>
          <span className='h-px flex-1 bg-border' />
          <Trans>or import a file</Trans>
          <span className='h-px flex-1 bg-border' />
        </div>
        <section className='flex items-center gap-3 rounded-lg border border-dashed px-3 py-2.5'>
          <div className='flex min-w-0 flex-1 flex-col'>
            <span className='text-[13px]'>
              <Trans>Theme file</Trans>
            </span>
            <span className='text-xs text-muted-foreground'>
              <Trans>A VS Code, T3 Code or Mood Code theme .json</Trans>
            </span>
          </div>
          <Button variant='outline' size='sm' onClick={() => void handleChooseFile()} disabled={isImporting}>
            <DownloadIcon /> <Trans>Choose file</Trans>
          </Button>
        </section>
        <section className='flex flex-col gap-1.5'>
          <label htmlFor='theme-json' className='text-[13px]'>
            <Trans>Theme JSON or link</Trans>
          </label>
          <Textarea
            id='theme-json'
            value={json}
            onChange={(event) => setJson(event.target.value)}
            placeholder={`${JSON_SAMPLE}\n\n${t`or https://…/theme.json`}`}
            spellCheck={false}
            rows={6}
            className='min-h-32 resize-y font-mono text-xs md:text-xs'
          />
        </section>
        {error ? (
          <p role='alert' className='text-xs text-destructive'>
            {error}
          </p>
        ) : null}
      </div>
      <DialogFooter>
        <Button variant='ghost' onClick={onClose}>
          <Trans>Cancel</Trans>
        </Button>
        <Button onClick={() => void handleImport(json)} disabled={!json.trim() || isImporting}>
          {isImporting ? <Spinner /> : <PlusIcon />} <Trans>Add theme</Trans>
        </Button>
      </DialogFooter>
    </>
  )
}

type SearchResultsProps = {
  search: Search
  installing: string | null
  installed: ReadonlySet<string>
  onInstall: (extension: ThemeExtension) => void
}

const SearchResults = ({ search, installing, installed, onInstall }: SearchResultsProps) => {
  useTranslate()
  switch (search.kind) {
    case 'idle':
      return null
    case 'loading':
      return (
        <div className='flex items-center gap-2 py-6 text-xs text-muted-foreground'>
          <Spinner /> <Trans>Searching Open VSX…</Trans>
        </div>
      )
    case 'failed':
      return <p className='py-2 text-xs text-destructive'>{search.message}</p>
    case 'done':
      if (search.results.length === 0)
        return (
          <p className='py-4 text-xs text-muted-foreground'>
            <Trans>No colour themes with an open licence match.</Trans>
          </p>
        )
      return (
        <div className='grid grid-cols-2 gap-2'>
          {search.results.map((extension) => {
            const { namespace, license } = extension
            const downloads = formatCompact(extension.downloads, i18n.locale)
            return (
              <article key={extension.id} className='flex flex-col gap-2 rounded-lg border bg-card p-2.5'>
                <div className='flex min-w-0 items-center gap-2.5'>
                  {extension.icon ? (
                    <img src={extension.icon} alt='' className='size-8 shrink-0 rounded' />
                  ) : (
                    <PackageIcon className='size-8 shrink-0 rounded bg-muted p-1.5 text-muted-foreground' />
                  )}
                  <div className='flex min-w-0 flex-col'>
                    <span className='truncate text-[13px] font-medium'>{extension.displayName}</span>
                    <span className='truncate text-xs text-muted-foreground'>
                      <Trans>
                        {namespace} · {downloads} downloads · {license}
                      </Trans>
                    </span>
                  </div>
                </div>
                <p className='line-clamp-2 min-h-8 text-xs text-muted-foreground'>{extension.description}</p>
                <Button
                  variant='outline'
                  size='xs'
                  className={cn('self-end', installed.has(extension.id) && 'text-muted-foreground')}
                  disabled={installing !== null}
                  onClick={() => onInstall(extension)}
                >
                  {installing === extension.id ? (
                    <Spinner />
                  ) : installed.has(extension.id) ? (
                    <CheckIcon />
                  ) : (
                    <DownloadIcon />
                  )}
                  {installed.has(extension.id) ? <Trans>Installed</Trans> : <Trans>Install</Trans>}
                </Button>
              </article>
            )
          })}
        </div>
      )
  }
}
