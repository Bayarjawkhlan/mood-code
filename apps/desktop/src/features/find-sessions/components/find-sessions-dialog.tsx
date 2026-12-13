import { plural } from '@lingui/core/macro'
import { Plural, Trans, useLingui } from '@lingui/react/macro'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from '@tanstack/react-router'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { Spinner } from '@/components/ui/spinner'
import { showThread } from '@/features/tabs/utils'
import { ProjectAvatar } from '@/features/workspace/components/project-avatar'
import { useWorkspace } from '@/features/workspace/store'
import { addProjectAt, localProjects, paletteProjects } from '@/features/workspace/utils'
import { useNow } from '@/hooks/use-now'
import { ipc } from '@/lib/ipc'
import type { CliHistorySearch, CliSource, FoundSession } from '@/lib/ipc'
import { cn } from '@/lib/utils'
import { ChevronDownIcon, HistoryIcon, SearchIcon } from 'lucide-react'
import { SEARCH_DEBOUNCE_MS } from '../constants'
import { importedThreadOf, ownSessionIds, pickedProject, sessionKey, sourceLabel } from '../sessions'
import { useFindSessions } from '../store'
import type { ProjectPick, SessionKey } from '../types'
import { importSession } from '../utils'
import { ProjectPicker } from './project-picker'
import { SessionPreview } from './session-preview'
import { SessionRow } from './session-row'

export const FindSessionsDialog = () => {
  const isOpen = useFindSessions((state) => state.isOpen)
  const setOpen = useFindSessions((state) => state.setOpen)

  return (
    <Dialog open={isOpen} onOpenChange={setOpen}>
      {isOpen ? <FindSessions onClose={() => setOpen(false)} /> : null}
    </Dialog>
  )
}

const FindSessions = ({ onClose }: { onClose: () => void }) => {
  const { t } = useLingui()
  const navigate = useNavigate()

  const allProjects = useWorkspace((state) => state.projects)
  const threads = useWorkspace((state) => state.threads)

  const now = useNow()
  const listRef = useRef<HTMLDivElement>(null)
  const [query, setQuery] = useState('')
  const [searched, setSearched] = useState('')
  const [source, setSource] = useState<CliSource | null>(null)
  const [result, setResult] = useState<CliHistorySearch | null>(null)
  const [revision, setRevision] = useState(0)
  const [home, setHome] = useState('')
  const [checked, setChecked] = useState<ReadonlyMap<SessionKey, FoundSession>>(new Map())
  const [activeKey, setActiveKey] = useState<SessionKey | null>(null)
  const [picks, setPicks] = useState<Readonly<Record<SessionKey, ProjectPick>>>({})
  const [resume, setResume] = useState(true)
  const [isImporting, setImporting] = useState(false)

  useEffect(() => {
    void ipc.cliHistoryWatch().catch((error: unknown) => console.error('Could not watch the CLI sessions', error))
    const unlisten = ipc.onCliHistoryChanged(() => setRevision((value) => value + 1))
    void ipc.homeDir().then(setHome, () => setHome(''))
    return () => {
      void unlisten.then((stop) => stop())
      void ipc.cliHistoryUnwatch().catch(() => undefined)
    }
  }, [])

  useEffect(() => {
    const timer = setTimeout(() => setSearched(query), SEARCH_DEBOUNCE_MS)
    return () => clearTimeout(timer)
  }, [query])

  useEffect(() => {
    let isCurrent = true
    ipc
      .cliHistorySearch(searched, source, ownSessionIds(useWorkspace.getState().threads))
      .then((next) => {
        if (isCurrent) setResult(next)
      })
      .catch((error: unknown) => {
        if (isCurrent) toast.error(t`Could not search the sessions`, { description: String(error) })
      })
    return () => {
      isCurrent = false
    }
  }, [searched, source, revision, t])

  const handleToggle = useCallback((session: FoundSession) => {
    setChecked((current) => {
      const next = new Map(current)
      const key = sessionKey(session)
      if (next.has(key)) next.delete(key)
      else next.set(key, session)
      return next
    })
  }, [])

  const handleActivate = useCallback((session: FoundSession) => setActiveKey(sessionKey(session)), [])

  const handlePick = useCallback((session: FoundSession, pick: ProjectPick) => {
    setPicks((current) => ({ ...current, [sessionKey(session)]: pick }))
  }, [])

  const handleAdd = useCallback((session: FoundSession, folder: string) => {
    const project = addProjectAt(folder)
    setPicks((current) => ({ ...current, [sessionKey(session)]: project.id }))
  }, [])

  const handlePickAll = (pick: ProjectPick) => {
    setPicks((current) => ({ ...current, ...Object.fromEntries([...checked.keys()].map((key) => [key, pick])) }))
  }

  const openThread = (threadId: string) => {
    onClose()
    showThread(threadId, navigate)
  }

  const handleImport = async () => {
    if (checked.size === 0 || isImporting) return
    setImporting(true)
    const opened: Array<string> = []
    let imported = 0
    for (const session of checked.values()) {
      try {
        const done = await importSession(
          { session, project: pickedProject(session, picks[sessionKey(session)], projects) },
          resume
        )
        opened.push(done.threadId)
        if (done.isNew) imported += 1
      } catch (error) {
        const prompt = session.title
        toast.error(t`Could not import “${prompt}”`, { description: String(error) })
      }
    }
    setImporting(false)
    const [first] = opened
    if (first === undefined) return
    if (imported > 0) {
      toast.success(
        plural(imported, { one: 'Imported # session as a thread', other: 'Imported # sessions as threads' })
      )
    }
    openThread(first)
  }

  const sessions = result?.sessions ?? []
  const year = new Date(now).getFullYear()
  const projects = useMemo(() => paletteProjects(localProjects(allProjects)), [allProjects])
  const active = sessions.find((session) => sessionKey(session) === activeKey) ?? sessions[0] ?? null

  const handleKeyDown = (event: React.KeyboardEvent) => {
    if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
      event.preventDefault()
      void handleImport()
      return
    }
    if (!active) return
    const at = sessions.indexOf(active)
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      const next = sessions[Math.min(sessions.length - 1, Math.max(0, at + (event.key === 'ArrowDown' ? 1 : -1)))]
      if (next) setActiveKey(sessionKey(next))
      requestAnimationFrame(() =>
        listRef.current?.querySelector('[data-session-row="active"]')?.scrollIntoView({ block: 'nearest' })
      )
    } else if (event.key === 'Enter' && importedThreadOf(threads, active) === undefined) {
      event.preventDefault()
      handleToggle(active)
    }
  }

  const counts = new Map(result?.counts.map((entry) => [entry.source, entry.count]))
  const selected = [...checked.values()]
  const selectedProjects = selected.map((session) => pickedProject(session, picks[sessionKey(session)], projects))
  const footerProject = selectedProjects[0] ?? null
  const isMixed = selectedProjects.some((project) => project?.id !== footerProject?.id)
  const isMatched = selected.every((session) => picks[sessionKey(session)] === undefined)
  const canResumeAny = selected.some((session) => session.canResume)
  const importedOf = (session: FoundSession) => {
    const thread = importedThreadOf(threads, session)
    if (!thread) return undefined
    return allProjects.find((project) => project.id === thread.projectId) ?? null
  }
  const activeThread = active ? importedThreadOf(threads, active) : undefined
  return (
    <DialogContent
      showCloseButton={false}
      onKeyDown={handleKeyDown}
      className='flex h-[min(780px,calc(100vh-4rem))] w-[min(1180px,calc(100vw-4rem))] max-w-none! flex-col gap-0 overflow-hidden rounded-[3px] p-0 sm:max-w-none'
    >
      <header className='flex items-center gap-3 border-b border-line px-4 py-3'>
        <HistoryIcon className='size-4 text-muted-foreground' />
        <DialogTitle className='label text-foreground'>
          <Trans>Find sessions</Trans>
        </DialogTitle>
        <DialogDescription className='min-w-0 flex-1 truncate text-[13px] text-muted-foreground'>
          <Trans>Sessions from the agent CLIs on this Mac, not your Mood Code threads</Trans>
        </DialogDescription>
        <kbd className='font-mono text-[11px] text-muted-foreground'>Esc</kbd>
      </header>
      <div className='flex flex-col gap-3 px-4 pt-3 pb-3'>
        <label className='flex h-10 items-center gap-2.5 input-field rounded-[3px] px-3'>
          <SearchIcon className='size-4 shrink-0 text-muted-foreground' />
          <input
            autoFocus
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={t`Search prompts and replies`}
            aria-label={t`Search sessions`}
            className='min-w-0 flex-1 bg-transparent text-[15px] outline-none'
          />
          {result?.indexing ? <Spinner className='size-3.5 text-muted-foreground' /> : null}
          <span className='shrink-0 font-mono text-[11px] text-muted-foreground'>
            <Plural value={result?.total ?? 0} one='# session' other='# sessions' />
            {' · '}
            <Trans>prompts and replies</Trans>
          </span>
        </label>
        <div role='radiogroup' aria-label={t`Agent`} className='flex flex-wrap gap-1.5'>
          <FilterChip isOn={source === null} onClick={() => setSource(null)} count={result?.total ?? null}>
            <Trans>All</Trans>
          </FilterChip>
          {result?.sources.map((info) => (
            <FilterChip
              key={info.source}
              isOn={source === info.source}
              isDisabled={!info.supported}
              hint={info.supported ? undefined : t`Mood Code cannot read this agent's sessions yet.`}
              onClick={() => setSource(info.source)}
              count={info.supported ? (counts.get(info.source) ?? 0) : null}
            >
              {sourceLabel(info.source)}
            </FilterChip>
          ))}
        </div>
      </div>
      <div className='grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)_minmax(0,1fr)] border-t border-line'>
        <div
          ref={listRef}
          role='listbox'
          aria-label={t`Sessions`}
          className='min-h-0 overflow-y-auto border-r border-line'
        >
          {sessions.map((session) => {
            const key = sessionKey(session)
            return (
              <SessionRow
                key={key}
                session={session}
                query={searched}
                home={home}
                year={year}
                isChecked={checked.has(key)}
                isActive={active !== null && sessionKey(active) === key}
                project={pickedProject(session, picks[key], projects)}
                projects={projects}
                importedInto={importedOf(session)}
                onToggle={handleToggle}
                onActivate={handleActivate}
                onPick={handlePick}
                onAdd={handleAdd}
              />
            )
          })}
          {result !== null && sessions.length === 0 ? (
            <p className='px-4 py-6 text-[13px] text-muted-foreground'>
              {result.indexing ? (
                <Trans>Reading the sessions on this Mac…</Trans>
              ) : searched.trim() === '' ? (
                <Trans>No sessions from other agent CLIs on this Mac.</Trans>
              ) : (
                <Trans>No session mentions that.</Trans>
              )}
            </p>
          ) : null}
        </div>
        <div className='flex min-h-0 flex-col'>
          {active ? (
            <SessionPreview
              key={sessionKey(active)}
              session={active}
              home={home}
              onOpenThread={activeThread ? () => openThread(activeThread.id) : null}
            />
          ) : null}
        </div>
      </div>
      <footer className='flex items-center gap-3 border-t border-line px-4 py-3'>
        <span className='font-mono text-[12px] text-muted-foreground tabular-nums'>
          <Plural value={checked.size} one='# selected' other='# selected' />
        </span>
        {checked.size > 0 ? (
          <>
            <span className='label'>
              <Trans>Project</Trans>
            </span>
            <ProjectPicker
              projects={projects}
              current={isMixed ? null : footerProject}
              addFolder={null}
              onPick={handlePickAll}
              onAdd={() => undefined}
            >
              <Button variant='outline' size='sm' className='max-w-44 rounded-[3px]'>
                {isMixed ? (
                  <Trans>Several</Trans>
                ) : footerProject ? (
                  <>
                    <ProjectAvatar project={footerProject} size='sm' />
                    <span className='truncate'>{footerProject.name}</span>
                  </>
                ) : (
                  <Trans>No project</Trans>
                )}
                <ChevronDownIcon />
              </Button>
            </ProjectPicker>
            {isMatched ? (
              <span className='hidden min-w-0 truncate font-mono text-[11px] text-muted-foreground xl:inline'>
                <Trans>matched by folder · change per session in the list</Trans>
              </span>
            ) : null}
          </>
        ) : null}
        <label
          className={cn(
            'ml-auto flex items-center gap-2 text-[13px]',
            checked.size > 0 && !canResumeAny && 'text-muted-foreground'
          )}
        >
          <Checkbox
            checked={resume && (checked.size === 0 || canResumeAny)}
            disabled={checked.size > 0 && !canResumeAny}
            onCheckedChange={(value) => setResume(value === true)}
          />
          <Trans>Resume in the same CLI session</Trans>
        </label>
        <Button variant='ghost' onClick={onClose}>
          <Trans>Cancel</Trans>
        </Button>
        <Button disabled={checked.size === 0 || isImporting} onClick={() => void handleImport()}>
          {isImporting ? <Spinner /> : null}
          <Plural value={checked.size} one='Import # as thread' other='Import # as threads' />
          <kbd className='font-mono text-[11px] opacity-60'>⌘↵</kbd>
        </Button>
      </footer>
    </DialogContent>
  )
}

type FilterChipProps = {
  isOn: boolean
  isDisabled?: boolean
  hint?: string
  count: number | null
  onClick: () => void
  children: React.ReactNode
}

const FilterChip = ({ isOn, isDisabled = false, hint, count, onClick, children }: FilterChipProps) => (
  <button
    type='button'
    role='radio'
    aria-checked={isOn}
    disabled={isDisabled}
    title={hint}
    onClick={onClick}
    className={cn(
      'flex h-7 items-center gap-2 rounded-[3px] border px-2.5 text-[13px] focus-ring disabled:opacity-50',
      isOn ? 'border-foreground text-foreground' : 'border-line text-fg2 hover:bg-raise'
    )}
  >
    {children}
    {count === null ? null : <span className='font-mono text-[11px] text-muted-foreground tabular-nums'>{count}</span>}
  </button>
)
