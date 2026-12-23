import { useLingui } from '@lingui/react/macro'
import { useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { Command, CommandGroup, CommandInput, CommandItem, CommandList, CommandShortcut } from '@/components/ui/command'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { useEditor } from '@/features/editor/store'
import { FileIcon } from '@/features/files/components/file-icon'
import { baseName, joinPath } from '@/features/files/paths'
import { rankedFiles } from '@/features/navigation/go-to'
import { useNow } from '@/hooks/use-now'
import { longAgo } from '@/lib/dates'
import { ipc } from '@/lib/ipc'
import type { GitHistoryEntry } from '@/lib/ipc'
import { GitBranchIcon, GitCommitHorizontalIcon } from 'lucide-react'
import { reasonText } from '../actions'
import { loadBase } from '../base'
import { useGitEditor } from '../store'
import type { FileBase } from '../types'
import { placeOf, shortId } from '../versions'

const MAX_SHOWN = 30

const LANE = `compare ${crypto.randomUUID()}`

type Choices = { base: FileBase; branches: Array<string>; commits: Array<GitHistoryEntry>; files: Array<string> }

const NO_CHOICES: Choices = { base: { type: 'none', reason: 'notRepo' }, branches: [], commits: [], files: [] }

const load = async (path: string, root: string): Promise<Choices> => {
  const [base, files] = await Promise.all([loadBase(path), ipc.listFiles(root).catch(() => [])])
  if (base.type === 'none') return { base, branches: [], commits: [], files }
  const [branches, history] = await Promise.all([
    ipc.gitBranches(base.root).then(
      (found) => found.branches.map(({ name }) => name),
      () => []
    ),
    base.commit === null || base.head === null
      ? null
      : ipc.gitHistory(LANE, base.root, base.commit, base.headName, null, 0).catch(() => null)
  ])
  return { base, branches, commits: history?.entries ?? [], files }
}

type CompareListProps = { path: string; choose: (action: () => void) => void }

const CompareList = ({ path, choose }: CompareListProps) => {
  const { t } = useLingui()
  const now = useNow()

  const [query, setQuery] = useState('')
  const [choices, setChoices] = useState<Choices>(NO_CHOICES)

  const { root, relativePath } = placeOf(path)

  useEffect(() => {
    let isOver = false
    load(path, root).then(
      (found) => {
        if (!isOver) setChoices(found)
      },
      (error: unknown) => console.error('Could not list what to compare with', error)
    )
    return () => {
      isOver = true
    }
  }, [path, root])

  const compareWithRev = async (rev: string, label: string, thenName?: string | null) => {
    const { base } = choices
    if (base.type === 'none') return
    const named = thenName === undefined ? base.headName : thenName
    try {
      const { text } = named === null ? { text: null } : await ipc.gitFileThen(base.root, rev, named)
      if (text === null) toast.info(t`${label} does not have this file, so all of it shows as new.`)
      const versus = { root: base.root, original: { rev, name: text === null ? null : named, label }, modified: null }
      useEditor.getState().openVersus(root, relativePath, versus)
    } catch (error) {
      toast.error(t`Could not compare with ${label}`, {
        description: error instanceof Error ? error.message : String(error)
      })
    }
  }

  const text = query.trim()
  const needle = text.toLowerCase()
  const branches = choices.branches.filter((name) => name.toLowerCase().includes(needle)).slice(0, MAX_SHOWN)
  const commits = choices.commits
    .filter(({ id, summary, author }) => id.startsWith(needle) || `${summary} ${author}`.toLowerCase().includes(needle))
    .slice(0, MAX_SHOWN)
  const others = choices.files.filter((file) => file !== relativePath)
  const files = text === '' ? [] : rankedFiles(others, [], text, MAX_SHOWN)
  const isGit = choices.base.type === 'known'
  // Anything else Git may know: a tag, a hash from elsewhere, HEAD~3.
  const isTyped = isGit && text !== '' && !/\s/.test(text) && !choices.branches.includes(text)
  const name = baseName(path)
  return (
    <Command shouldFilter={false}>
      <CommandInput
        aria-label={t`Branch, commit or file`}
        placeholder={t`Compare ${name} with a branch, commit or file`}
        value={query}
        onValueChange={setQuery}
      />
      <CommandList className='max-h-96'>
        {choices.base.type === 'none' && choices.base.reason !== 'notRepo' ? (
          <p className='px-3 pt-2 text-xs text-muted-foreground'>{reasonText(choices.base.reason)}</p>
        ) : null}
        {branches.length > 0 ? (
          <CommandGroup heading={t`Branches`}>
            {branches.map((branch) => (
              <CommandItem
                key={branch}
                value={`branch ${branch}`}
                onSelect={() => choose(() => void compareWithRev(branch, branch))}
              >
                <GitBranchIcon />
                <span className='min-w-0 truncate'>{branch}</span>
              </CommandItem>
            ))}
          </CommandGroup>
        ) : null}
        {commits.length > 0 ? (
          <CommandGroup heading={t`Commits of this file`}>
            {commits.map(({ id, summary, time, name: then }) => (
              <CommandItem
                key={id}
                value={`commit ${id}`}
                onSelect={() => choose(() => void compareWithRev(id, shortId(id), then))}
              >
                <GitCommitHorizontalIcon />
                <span className='min-w-0 truncate'>{summary}</span>
                <CommandShortcut className='shrink-0 tracking-normal'>
                  {longAgo(time * 1000, now)} · {shortId(id)}
                </CommandShortcut>
              </CommandItem>
            ))}
          </CommandGroup>
        ) : null}
        {files.length > 0 ? (
          <CommandGroup heading={t`Files`}>
            {files.map((file) => (
              <CommandItem
                key={file}
                value={`file ${file}`}
                title={file}
                onSelect={() =>
                  choose(() => useEditor.getState().openCompare(root, relativePath, joinPath(root, file)))
                }
              >
                <FileIcon name={baseName(file)} />
                <span className='max-w-[70%] shrink-0 truncate'>{baseName(file)}</span>
                <span className='min-w-0 truncate text-xs text-muted-foreground'>
                  {file.slice(0, -baseName(file).length - 1)}
                </span>
              </CommandItem>
            ))}
          </CommandGroup>
        ) : null}
        {isTyped ? (
          <CommandGroup heading={t`Tag, hash or other name`}>
            <CommandItem value='typed' onSelect={() => choose(() => void compareWithRev(text, text))}>
              <GitCommitHorizontalIcon />
              <span className='min-w-0 truncate'>{text}</span>
            </CommandItem>
          </CommandGroup>
        ) : null}
        {text === '' ? (
          <p className='px-3 py-2 text-xs text-muted-foreground'>{t`Type to find another file.`}</p>
        ) : null}
      </CommandList>
    </Command>
  )
}

export const CompareDialog = () => {
  const { t } = useLingui()
  const path = useGitEditor((state) => state.comparing)
  const setComparing = useGitEditor((state) => state.setComparing)

  // What was chosen runs once the dialog is gone, which would otherwise hand the focus back to where it was.
  const chosenRef = useRef<(() => void) | null>(null)

  const choose = (action: () => void) => {
    chosenRef.current = action
    setComparing(null)
  }

  const name = path === null ? '' : baseName(path)
  return (
    <Dialog open={path !== null} onOpenChange={(open) => (open ? null : setComparing(null))}>
      <DialogHeader className='sr-only'>
        <DialogTitle>{t`Compare ${name} with…`}</DialogTitle>
        <DialogDescription>{t`A branch, a commit or another file`}</DialogDescription>
      </DialogHeader>
      <DialogContent
        showCloseButton={false}
        onCloseAutoFocus={(event) => {
          const action = chosenRef.current
          chosenRef.current = null
          if (!action) return
          event.preventDefault()
          action()
        }}
        className='top-1/3 translate-y-0 overflow-hidden p-0 sm:max-w-xl'
      >
        {path === null ? null : <CompareList path={path} choose={choose} />}
      </DialogContent>
    </Dialog>
  )
}
