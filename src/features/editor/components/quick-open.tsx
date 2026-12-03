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
import { fileIconSvg, joinPath } from '@/features/files/utils'
import { useWorkspace } from '@/features/workspace/store'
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
  const open = useEditor((state) => state.quickOpen)
  const setOpen = useEditor((state) => state.setQuickOpen)
  const openFile = useEditor((state) => state.openFile)
  const project = useWorkspace((state) => state.projects.find((item) => item.id === state.activeProjectId))

  const [files, setFiles] = useState<Array<string>>([])
  const [query, setQuery] = useState('')

  useEffect(() => {
    if (!open || !project) return
    setQuery('')
    ipc.listFiles(project.path).then(setFiles, () => setFiles([]))
  }, [open, project])

  const handleSelect = (relative: string) => {
    if (!project) return
    openFile(joinPath(project.path, relative))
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
  return (
    <CommandDialog open={open} onOpenChange={setOpen} title="Go to file" description="Search files in the project">
      <Command shouldFilter={false}>
      <CommandInput
        placeholder={project ? `Search ${project.name}…` : 'Open a project first'}
        value={query}
        onValueChange={setQuery}
      />
      <CommandList>
        <CommandEmpty>No files found.</CommandEmpty>
        <CommandGroup>
          {results.map((file) => (
            <CommandItem key={file} value={file} onSelect={() => handleSelect(file)}>
              <span
                className="size-4 shrink-0 [&>svg]:size-4"
                dangerouslySetInnerHTML={{ __html: fileIconSvg(file.split('/').pop() ?? file) }}
              />
              <span className="truncate">{file}</span>
            </CommandItem>
          ))}
        </CommandGroup>
      </CommandList>
      </Command>
    </CommandDialog>
  )
}
