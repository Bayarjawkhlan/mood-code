import { useLingui } from '@lingui/react/macro'
import { useEffect, useState } from 'react'
import {
  Command,
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList
} from '@/components/ui/command'
import { FileIcon } from '@/features/files/components/file-icon'
import { baseName, joinPath } from '@/features/files/paths'
import { useActiveProject, useActiveProjectRoot } from '@/features/workspace/utils'
import { ipc } from '@/lib/ipc'
import { useEditor } from '../store'

const MAX_RESULTS = 60

const fuzzyScore = (query: string, candidate: string) => {
  const lowerCandidate = candidate.toLowerCase()
  let score = 0
  let position = -1
  for (const char of query.toLowerCase()) {
    const next = lowerCandidate.indexOf(char, position + 1)
    if (next === -1) return -1
    score += next === position + 1 ? 3 : 1
    position = next
  }
  const name = lowerCandidate.split('/').pop() ?? lowerCandidate
  return score + (name.includes(query.toLowerCase()) ? 20 : 0) - candidate.length / 100
}

export const QuickOpen = () => {
  const { t } = useLingui()
  const open = useEditor((state) => state.quickOpen)
  const setOpen = useEditor((state) => state.setQuickOpen)
  const openFile = useEditor((state) => state.openFile)
  const project = useActiveProject()
  const root = useActiveProjectRoot()

  const [files, setFiles] = useState<Array<string>>([])
  const [query, setQuery] = useState('')
  const [shownProject, setShownProject] = useState<typeof project>(null)

  const openProject = open ? (project ?? null) : null
  if (openProject !== shownProject) {
    setShownProject(openProject)
    if (openProject) setQuery('')
  }

  useEffect(() => {
    if (!open || root === null) return
    ipc.listFiles(root).then(setFiles, () => setFiles([]))
  }, [open, root])

  const handleSelect = (relative: string) => {
    if (root === null) return
    openFile(joinPath(root, relative))
    setOpen(false)
  }

  const results = query
    ? files
        .map((file) => ({ file, score: fuzzyScore(query, file) }))
        .filter((result) => result.score >= 0)
        .sort((a, b) => b.score - a.score)
        .slice(0, MAX_RESULTS)
        .map((result) => result.file)
    : files.slice(0, MAX_RESULTS)
  const projectName = project?.name ?? ''
  return (
    <CommandDialog
      open={open}
      onOpenChange={setOpen}
      title={t`Go to file`}
      description={t`Search files in the project`}
    >
      <Command shouldFilter={false}>
        <CommandInput
          placeholder={project ? t`Search ${projectName}…` : t`Open a project first`}
          value={query}
          onValueChange={setQuery}
        />
        <CommandList>
          <CommandEmpty>{t`No files found.`}</CommandEmpty>
          <CommandGroup>
            {results.map((file) => (
              <CommandItem key={file} value={file} onSelect={() => handleSelect(file)}>
                <FileIcon name={baseName(file)} />
                <span className='truncate'>{file}</span>
              </CommandItem>
            ))}
          </CommandGroup>
        </CommandList>
      </Command>
    </CommandDialog>
  )
}
