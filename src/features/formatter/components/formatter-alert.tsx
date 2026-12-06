import { CheckIcon, CircleAlertIcon, XIcon } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'

import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Spinner } from '@/components/ui/spinner'
import type { Project } from '@/features/workspace/types'
import type { MissingFormatter } from '@/lib/ipc'

import { INSTALLERS } from '../constants'
import { useFormatter } from '../store'
import type { InstallState } from '../types'
import { installFormatter, missingFormatters, rememberMissing } from '../utils'

export const FormatterAlert = ({ project }: { project: Project }) => {
  const declined = useFormatter((state) => state.declined)
  const decline = useFormatter((state) => state.decline)

  const logRef = useRef<HTMLPreElement>(null)
  const [missing, setMissing] = useState<Array<MissingFormatter>>([])
  const [install, setInstall] = useState<InstallState>({ status: 'idle' })

  const projectId = project.id
  const projectPath = project.path

  useEffect(() => {
    let isCurrent = true
    void missingFormatters(projectId, projectPath).then((found) => {
      if (isCurrent) setMissing(found)
    })
    return () => {
      isCurrent = false
    }
  }, [projectId, projectPath])

  const lineCount = install.status === 'idle' ? 0 : install.lines.length
  useEffect(() => {
    const log = logRef.current
    if (log) log.scrollTop = log.scrollHeight
  }, [lineCount])

  const prompt = missing.find((item) => !(declined[project.id] ?? []).includes(item.tool))

  const handleFinish = () => {
    if (!prompt) return
    const rest = missing.filter((item) => item.tool !== prompt.tool)
    rememberMissing(project.id, rest)
    setMissing(rest)
    setInstall({ status: 'idle' })
  }

  const handleNotNow = () => {
    if (!prompt) return
    decline(project.id, prompt.tool)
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

  if (!prompt) return null

  const installer = INSTALLERS[prompt.tool]
  return (
    <div className="shrink-0 px-2 pb-2">
      <Alert className="gap-2 bg-background/60 text-[12px]">
        <AlertDescription className="text-[12px] leading-5 text-foreground">
          {install.status === 'done' ? (
            <span className="flex items-start gap-1.5">
              <CheckIcon className="mt-0.5 size-3.5 shrink-0 text-git-added" />
              {installer.name} is installed and will format {prompt.language} files.
            </span>
          ) : (
            `This project has ${prompt.language} files. Install ${installer.name} to format them?`
          )}
        </AlertDescription>
        {install.status === 'idle' ? (
          <p className="truncate text-[11px] text-muted-foreground" title={installer.command}>
            Runs <code className="font-mono text-foreground">{installer.command}</code>
          </p>
        ) : null}
        {install.status === 'running' || install.status === 'failed' ? (
          <pre
            ref={logRef}
            aria-live="polite"
            className="max-h-32 min-h-12 overflow-auto rounded-md bg-muted px-2 py-1.5 font-mono text-[11px] leading-relaxed whitespace-pre-wrap text-muted-foreground"
          >
            {install.lines.join('\n') || 'Starting…'}
          </pre>
        ) : null}
        {install.status === 'failed' ? (
          <p className="flex items-start gap-1.5 text-[11px] text-destructive">
            <CircleAlertIcon className="mt-px size-3.5 shrink-0" />
            {install.message}
          </p>
        ) : null}
        <div className="flex items-center justify-end gap-1.5">
          {install.status === 'done' ? (
            <Button size="xs" variant="ghost" onClick={handleFinish}>
              <XIcon />
              Dismiss
            </Button>
          ) : (
            <>
              <Button size="xs" variant="ghost" disabled={install.status === 'running'} onClick={handleNotNow}>
                Not now
              </Button>
              <Button size="xs" disabled={install.status === 'running'} onClick={() => void handleInstall()}>
                {install.status === 'running' ? <Spinner /> : null}
                {install.status === 'running' ? 'Installing…' : install.status === 'failed' ? 'Try again' : 'Install'}
              </Button>
            </>
          )}
        </div>
      </Alert>
    </div>
  )
}
