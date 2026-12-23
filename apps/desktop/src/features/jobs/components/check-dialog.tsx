import { Plural, Trans, useLingui } from '@lingui/react/macro'
import { useEffect, useRef, useState } from 'react'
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
import { EditorField } from '@/features/schedules/components/editor-layout'
import { ProjectAvatar } from '@/features/workspace/components/project-avatar'
import { newId, useWorkspace } from '@/features/workspace/store'
import type { Project, ProjectId } from '@/features/workspace/types'
import type { CheckSuggestion } from '@/lib/ipc'
import { ipc } from '@/lib/ipc'
import { ChevronDownIcon } from 'lucide-react'
import { CHECK_MINUTES } from '../constants'
import { useJobDialogs } from '../dialogs'
import { errorText } from '../now'
import { clampTo } from '../parse'
import { refreshNow } from '../runner'
import { useJobs } from '../store'
import type { CheckRun } from '../types'
import { ProjectSelect } from './project-select'
import { RunOutput } from './run-output'
import { UnsavedDialog } from './unsaved-dialog'

export const CheckDialog = () => {
  const checkFor = useJobDialogs((state) => state.checkFor)
  const setCheckFor = useJobDialogs((state) => state.setCheckFor)
  const project = useWorkspace((state) => state.projects.find((candidate) => candidate.id === checkFor) ?? null)

  const isTyped = useRef(false)
  // Where it goes once the user has said that the typed command may be lost: another project, or away.
  const [leaving, setLeaving] = useState<{ to: ProjectId | null } | null>(null)

  const go = (to: ProjectId | null) => {
    isTyped.current = false
    setLeaving(null)
    setCheckFor(to)
  }
  const askToGo = (to: ProjectId | null) => (isTyped.current ? setLeaving({ to }) : go(to))

  return (
    <>
      <Dialog open={project !== null} onOpenChange={(open) => (open ? null : askToGo(null))}>
        <DialogContent className='flex max-h-[86vh] flex-col gap-0 p-0 sm:max-w-xl'>
          {project ? (
            <CheckForm
              key={project.id}
              project={project}
              onType={(isChanged) => {
                isTyped.current = isChanged
              }}
              onPick={askToGo}
              onDone={() => go(null)}
            />
          ) : null}
        </DialogContent>
      </Dialog>
      <UnsavedDialog
        isOpen={leaving !== null}
        onStay={() => setLeaving(null)}
        onLeave={() => go(leaving?.to ?? null)}
      />
    </>
  )
}

type CheckFormProps = {
  project: Project
  onType: (isChanged: boolean) => void
  onPick: (projectId: ProjectId) => void
  onDone: () => void
}

const CheckForm = ({ project, onType, onPick, onDone }: CheckFormProps) => {
  const { t } = useLingui()
  const confirmed = useJobs((state) => state.checks[project.id])
  const setCheck = useJobs((state) => state.setCheck)

  const [command, setCommand] = useState(confirmed?.command ?? '')
  const [minutes, setMinutes] = useState(String(confirmed?.minutes ?? CHECK_MINUTES.usual))
  const [suggestions, setSuggestions] = useState<ReadonlyArray<CheckSuggestion> | null>(null)
  const { run, isRunning, start, stop } = useTryRun()
  const { path } = project
  const hasConfirmed = confirmed !== undefined

  useEffect(() => {
    let isCurrent = true
    void ipc
      .jobCheckSuggest(path)
      .catch((error: unknown) => {
        console.error('Could not look for a check command', error)
        return []
      })
      .then((found) => {
        if (!isCurrent) return
        setSuggestions(found)
        if (!hasConfirmed) setCommand((typed) => (typed === '' ? (found[0]?.command ?? '') : typed))
      })
    return () => {
      isCurrent = false
    }
  }, [path, hasConfirmed])

  const wanted = command.trim()
  const limit = clampTo(CHECK_MINUTES, Number(minutes) || CHECK_MINUTES.usual)

  const handleConfirm = () => {
    if (wanted === '') return
    setCheck(project.id, { command: wanted, minutes: limit, confirmedAt: Date.now() })
    refreshNow()
    onDone()
  }

  const handleRemove = () => {
    setCheck(project.id, null)
    refreshNow()
    onDone()
  }

  return (
    <>
      <DialogHeader className='shrink-0 border-b border-line px-5 py-3.5'>
        <DialogTitle>
          <Trans>Check command</Trans>
        </DialogTitle>
        <DialogDescription className='text-[12.5px]'>
          <Trans>
            Mood Code runs it each time an agent hands in, on a clean copy of the job’s commit and without asking again.
            A failure goes back to the agent.
          </Trans>
        </DialogDescription>
      </DialogHeader>
      <div className='flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-5 py-4 text-[13px]'>
        <EditorField label={t`Project`}>
          <ProjectSelect
            value={project.id}
            onChange={onPick}
            trigger={
              <Button variant='outline' size='sm' className='w-fit max-w-full'>
                <ProjectAvatar project={project} size='sm' />
                <span className='truncate'>{project.name}</span>
                <ChevronDownIcon data-icon='inline-end' />
              </Button>
            }
          />
        </EditorField>
        <EditorField
          label={t`Command`}
          htmlFor='check-command'
          hint={
            <Trans>
              Mood Code keeps this text itself. An agent cannot change it, and you are told when a job changed the
              scripts it runs.
            </Trans>
          }
        >
          <Input
            id='check-command'
            autoFocus
            spellCheck={false}
            value={command}
            placeholder='pnpm test'
            onChange={(event) => {
              setCommand(event.target.value)
              const typed = event.target.value.trim()
              onType(typed !== '' && typed !== confirmed?.command)
            }}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !event.nativeEvent.isComposing) handleConfirm()
            }}
            className='font-mono text-[12.5px]'
          />
          {suggestions !== null && suggestions.length > 0 ? (
            <ul aria-label={t`Found in the project`} className='flex flex-wrap gap-1.5 pt-0.5'>
              {suggestions.map(({ command: found, from }) => (
                <li key={found}>
                  <Button
                    variant='outline'
                    size='xs'
                    aria-pressed={found === wanted}
                    title={t`From ${from}`}
                    onClick={() => setCommand(found)}
                    className='font-mono text-[11.5px] font-normal aria-pressed:border-foreground'
                  >
                    {found}
                  </Button>
                </li>
              ))}
            </ul>
          ) : null}
        </EditorField>
        <EditorField label={t`Time limit in minutes`} htmlFor='check-minutes'>
          <Input
            id='check-minutes'
            type='number'
            min={CHECK_MINUTES.min}
            max={CHECK_MINUTES.max}
            value={minutes}
            onChange={(event) => setMinutes(event.target.value)}
            onBlur={() => setMinutes(String(limit))}
            className='w-24 font-mono text-[12.5px]'
          />
        </EditorField>
        <div className='flex flex-col gap-2'>
          <div className='flex flex-wrap items-center gap-2.5'>
            {isRunning ? (
              <Button variant='outline' size='sm' onClick={stop}>
                <Trans>Stop</Trans>
              </Button>
            ) : (
              <Button
                variant='outline'
                size='sm'
                disabled={wanted === ''}
                onClick={() => void start(path, wanted, limit)}
              >
                <Trans>Try it now</Trans>
              </Button>
            )}
            <span role='status' className='min-w-0 flex-1 text-[12px] text-muted-foreground'>
              {isRunning ? (
                <Plural
                  value={limit}
                  one='Runs in a clean copy of the last commit, for # minute at most…'
                  other='Runs in a clean copy of the last commit, for # minutes at most…'
                />
              ) : (
                <Trans>Runs it once in a clean copy of the last commit, as it will for each job.</Trans>
              )}
            </span>
          </div>
          {run ? <RunOutput run={run} /> : null}
          <p className='text-[12px] text-muted-foreground'>
            <Trans>
              Folders of a package manager, such as node_modules, come from your project folder. When jobs change
              dependencies, let the command start with the install.
            </Trans>
          </p>
        </div>
      </div>
      <DialogFooter className='mx-0 mb-0 shrink-0 flex-wrap border-t border-line px-5 py-3'>
        {hasConfirmed ? (
          <Button variant='ghost' onClick={handleRemove} className='sm:mr-auto'>
            <Trans>Run no check</Trans>
          </Button>
        ) : null}
        <Button variant='outline' onClick={onDone}>
          <Trans>Cancel</Trans>
        </Button>
        <Button disabled={wanted === ''} onClick={handleConfirm}>
          <Trans>Run it after each hand-in</Trans>
        </Button>
      </DialogFooter>
    </>
  )
}

const useTryRun = () => {
  const [run, setRun] = useState<CheckRun | null>(null)
  const [isRunning, setIsRunning] = useState(false)
  const runId = useRef<string | null>(null)

  const stop = () => {
    if (runId.current === null) return
    ipc.jobCheckStop(runId.current).catch((error: unknown) => console.error('Could not stop the check', error))
    runId.current = null
    setIsRunning(false)
  }

  useEffect(() => stop, [])

  const start = async (folder: string, command: string, minutes: number) => {
    const id = newId()
    runId.current = id
    setRun(null)
    setIsRunning(true)
    const at = Date.now()
    const finish = (result: Pick<CheckRun, 'outcome' | 'code' | 'output' | 'durationMs'>) => {
      if (runId.current !== id) return
      runId.current = null
      setIsRunning(false)
      setRun({ at, tree: null, command, ...result })
    }
    try {
      const head = await ipc.jobStart(folder, null, null)
      if (runId.current !== id) return
      const { outcome, code, output, durationMs } = await ipc.jobCheckRun(
        id,
        folder,
        command,
        minutes * 60,
        head === null ? null : { commit: head, base: null, isAlone: false, owner: folder }
      )
      if (outcome !== 'stopped') finish({ outcome, code, output, durationMs })
    } catch (error) {
      finish({ outcome: 'broken', code: null, output: errorText(error), durationMs: 0 })
    }
  }

  return { run, isRunning, start, stop }
}
