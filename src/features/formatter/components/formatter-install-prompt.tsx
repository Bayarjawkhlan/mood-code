import { CheckIcon, CircleAlertIcon } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'

import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle
} from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import { Spinner } from '@/components/ui/spinner'
import { useActiveProject } from '@/features/workspace/utils'
import { type MissingFormatter, ipc } from '@/lib/ipc'

import { INSTALLERS } from '../constants'
import { useFormatter } from '../store'
import type { InstallState } from '../types'
import { installFormatter } from '../utils'

type Pending = { projectId: string; missing: Array<MissingFormatter> }

// Checked once per project per app run; a decline is remembered across runs by the store.
const checkedProjects = new Set<string>()

export const FormatterInstallPrompt = () => {
  const project = useActiveProject()
  const declined = useFormatter((state) => state.declined)
  const decline = useFormatter((state) => state.decline)

  const logRef = useRef<HTMLPreElement>(null)
  const [pending, setPending] = useState<Pending | null>(null)
  const [install, setInstall] = useState<InstallState>({ status: 'idle' })

  const projectId = project?.id ?? null
  const projectPath = project?.path ?? null

  useEffect(() => {
    if (projectId === null || projectPath === null || checkedProjects.has(projectId)) return
    checkedProjects.add(projectId)
    ipc
      .formattersMissing(projectPath)
      .then((missing) => {
        if (missing.length > 0) setPending({ projectId, missing })
      })
      .catch((error: unknown) => console.error('Could not check for missing formatters', error))
  }, [projectId, projectPath])

  const lineCount = install.status === 'idle' ? 0 : install.lines.length
  useEffect(() => {
    const log = logRef.current
    if (log) log.scrollTop = log.scrollHeight
  }, [lineCount])

  const prompt =
    pending && pending.projectId === projectId
      ? pending.missing.find((item) => !(declined[pending.projectId] ?? []).includes(item.tool))
      : undefined

  const finish = (tool: MissingFormatter['tool']) => {
    setInstall({ status: 'idle' })
    setPending((current) =>
      current ? { ...current, missing: current.missing.filter((item) => item.tool !== tool) } : current
    )
  }

  const handleNotNow = () => {
    if (!prompt || !pending) return
    decline(pending.projectId, prompt.tool)
    setInstall({ status: 'idle' })
  }

  const handleInstall = async () => {
    if (!prompt) return
    setInstall({ status: 'running', lines: [] })
    let lines: Array<string> = []
    try {
      await installFormatter(prompt.tool, (next) => {
        lines = next
        setInstall({ status: 'running', lines: next })
      })
      setInstall({ status: 'done', lines })
    } catch (error) {
      setInstall({ status: 'failed', lines, message: String(error) })
    }
  }

  const handleOpenChange = (open: boolean) => {
    if (open || !prompt) return
    if (install.status === 'running') return
    if (install.status === 'done') finish(prompt.tool)
    else handleNotNow()
  }

  if (!prompt) return null

  const installer = INSTALLERS[prompt.tool]

  return (
    <AlertDialog open onOpenChange={handleOpenChange}>
      <AlertDialogContent className="data-[size=default]:sm:max-w-lg">
        <AlertDialogHeader>
          <AlertDialogTitle>Install {installer.name}?</AlertDialogTitle>
          <AlertDialogDescription>
            This project has {prompt.language} files. Install {installer.name} to format them?
          </AlertDialogDescription>
        </AlertDialogHeader>
        {install.status === 'idle' ? (
          <p className="text-xs text-muted-foreground">
            Runs <code className="font-mono text-foreground">{installer.command}</code>
          </p>
        ) : (
          <div className="grid gap-2">
            <pre
              ref={logRef}
              aria-live="polite"
              className="max-h-48 min-h-24 overflow-auto rounded-md bg-muted px-3 py-2 font-mono text-[11px] leading-relaxed whitespace-pre-wrap text-muted-foreground"
            >
              {install.lines.join('\n') || 'Starting…'}
            </pre>
            {install.status === 'done' ? (
              <p className="flex items-center gap-1.5 text-xs text-foreground">
                <CheckIcon className="size-3.5 text-git-added" />
                {installer.name} is installed and will format {prompt.language} files.
              </p>
            ) : null}
            {install.status === 'failed' ? (
              <p role="alert" className="flex items-start gap-1.5 text-xs text-destructive">
                <CircleAlertIcon className="mt-px size-3.5 shrink-0" />
                {install.message}
              </p>
            ) : null}
          </div>
        )}
        <AlertDialogFooter>
          {install.status === 'done' ? (
            <Button onClick={() => finish(prompt.tool)}>Done</Button>
          ) : (
            <>
              <Button variant="outline" disabled={install.status === 'running'} onClick={handleNotNow}>
                Not now
              </Button>
              <Button disabled={install.status === 'running'} onClick={handleInstall}>
                {install.status === 'running' ? <Spinner /> : null}
                {install.status === 'running' ? 'Installing…' : install.status === 'failed' ? 'Try again' : 'Install'}
              </Button>
            </>
          )}
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
