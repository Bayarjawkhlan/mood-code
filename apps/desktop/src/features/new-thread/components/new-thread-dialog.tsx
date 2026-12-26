import { Trans } from '@lingui/react/macro'
import { useShallow } from 'zustand/react/shallow'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { RefObject } from 'react'
import { useNavigate } from '@tanstack/react-router'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Spinner } from '@/components/ui/spinner'
import { Composer } from '@/features/composer/components/composer'
import type { ComposerHandle, ComposerSubmission } from '@/features/composer/types'
import { cancelDictationAt } from '@/features/composer/utils'
import { EnvironmentNotice } from '@/features/environments/components/environment-notice'
import { useEnvironment, useEnvironments } from '@/features/environments/store'
import { isConnected, remoteStart } from '@/features/environments/utils'
import { switchForThread } from '@/features/git/utils'
import { isJobCommand, takeJobCommand } from '@/features/jobs/utils'
import { useProviders } from '@/features/models/store'
import type { ModelChoice } from '@/features/models/types'
import { opensAutomation, takeAutomate } from '@/features/schedules/utils'
import { useSettings } from '@/features/settings/store'
import { useCommandKeys } from '@/features/shortcuts/store'
import { formatCombo } from '@/features/shortcuts/utils'
import { composerEntries } from '@/features/threads/composer-entries'
import {
  choiceProvider,
  defaultChoice,
  pickNewThreadChoice,
  startThread,
  toPrompt,
  useCatalogCommands,
  useThreadNavigator
} from '@/features/threads/utils'
import { useDictation } from '@/features/voice/dictation'
import { NO_PROJECT } from '@/features/workspace/constants'
import { useWorkspace } from '@/features/workspace/store'
import type { Project } from '@/features/workspace/types'
import { pickProjectFolder } from '@/features/workspace/utils'
import { branchToSwitchTo } from '@/features/worktrees/folder-branch'
import type { WorkspaceChoice } from '@/features/worktrees/types'
import { effectiveWorkspace, useBranches } from '@/features/worktrees/utils'
import { useNow } from '@/hooks/use-now'
import { ipc } from '@/lib/ipc'
import { FileIcon, FolderIcon, PaperclipIcon } from 'lucide-react'
import { moveChoice } from '../choices'
import { NOW_TICK_MS } from '../constants'
import { useNewThread } from '../store'
import {
  groupChoices,
  lastUsedProjectId,
  projectGroups,
  threadCounts,
  useNewThreadProject,
  useSwitchBlock
} from '../utils'
import { ProjectList } from './project-list'
import { ThreadOptions } from './thread-options'

const FOCUSED_COMPOSER = '[data-shortcut-context="thread"][data-focused] [data-composer-input]'

export const NewThreadDialog = () => {
  const isOpen = useNewThread((state) => state.isOpen)
  const close = useNewThread((state) => state.close)

  const returnFocusRef = useRef<HTMLElement | null>(null)
  const hasStartedRef = useRef(false)
  const isSwitchingRef = useRef(false)

  useThreadNavigator()

  // Radix hides the page from assistive tech before it moves focus into the dialog, so the focused element lets go first.
  useLayoutEffect(() => {
    if (!isOpen) return
    const active = document.activeElement
    returnFocusRef.current = active instanceof HTMLElement && active !== document.body ? active : null
    returnFocusRef.current?.blur()
    hasStartedRef.current = false
  }, [isOpen])

  const handleStarted = (shown: boolean) => {
    hasStartedRef.current = shown
    close()
  }

  // A thread that opens takes focus in its own composer, once its split has rendered; otherwise focus goes back.
  const handleCloseAutoFocus = (event: Event) => {
    event.preventDefault()
    if (!hasStartedRef.current) {
      returnFocusRef.current?.focus()
      return
    }
    requestAnimationFrame(() =>
      (
        document.querySelector<HTMLElement>(FOCUSED_COMPOSER) ??
        document.querySelector<HTMLElement>('[data-composer-input]')
      )?.focus()
    )
  }

  // Escape closes the composer's completion list first, then cancels a dictation.
  const handleEscapeKeyDown = (event: KeyboardEvent) => {
    if (!(event.target instanceof Element)) return
    const hasCompletions = event.target.closest('.cm-editor')?.querySelector('.cm-tooltip-autocomplete')
    if (hasCompletions || cancelDictationAt(event.target)) event.preventDefault()
  }

  return (
    <Dialog open={isOpen} onOpenChange={(open) => (open || isSwitchingRef.current ? null : close())}>
      <DialogContent
        showCloseButton={false}
        data-drop-zone='modal'
        onCloseAutoFocus={handleCloseAutoFocus}
        onEscapeKeyDown={handleEscapeKeyDown}
        className='top-[12vh] flex max-h-[80vh] translate-y-0 flex-col gap-0 overflow-hidden p-0 sm:max-w-3xl'
      >
        <DialogTitle className='sr-only'>
          <Trans>New thread</Trans>
        </DialogTitle>
        <DialogDescription className='sr-only'>
          <Trans>Write the first prompt and pick where the thread runs</Trans>
        </DialogDescription>
        <NewThreadForm isSwitchingRef={isSwitchingRef} onStarted={handleStarted} />
      </DialogContent>
    </Dialog>
  )
}

type NewThreadFormProps = { isSwitchingRef: RefObject<boolean>; onStarted: (shown: boolean) => void }

const NewThreadForm = ({ isSwitchingRef, onStarted }: NewThreadFormProps) => {
  const navigate = useNavigate()

  const initialPrompt = useNewThread((state) => state.prompt)
  const setProject = useNewThread((state) => state.setProject)
  const projects = useWorkspace((state) => state.projects)
  const counts = useWorkspace(useShallow((state) => threadCounts(state.threads)))
  const environments = useEnvironments((state) => state.environments)
  const lastChoice = useProviders((state) => state.lastChoice)
  const instances = useProviders((state) => state.instances)
  const usage = useProviders((state) => state.usage)
  const fallbackChain = useSettings((state) => state.fallbackChain)
  const defaultAccess = useSettings((state) => state.access)
  const sendWith = useSettings((state) => state.sendWith)
  const newThreadKeys = useCommandKeys('thread.new')
  const project = useNewThreadProject()
  const environmentId = project?.environmentId
  const environment = useEnvironment(environmentId)
  const remoteProviders = useEnvironments((state) => (environmentId ? state.providers[environmentId] : undefined))

  const composerRef = useRef<ComposerHandle>(null)
  const projectId = project?.id ?? null
  // A thread from a GitHub issue starts on the default agent rather than the last pick.
  const [picked, setPicked] = useState<ModelChoice | null>(() =>
    initialPrompt === null ? null : defaultChoice(useSettings.getState().defaultAgent)
  )
  const [pickedFor, setPickedFor] = useState(projectId)
  const [pickedWorkspace, setPickedWorkspace] = useState<WorkspaceChoice | null>(
    () => useNewThread.getState().workspace
  )
  const [text, setText] = useState('')
  const [query, setQuery] = useState('')
  const [isStarting, setIsStarting] = useState(false)
  const [isSwitching, setIsSwitching] = useState(false)
  const [check, setCheck] = useState(0)
  const isLocalProject = project !== null && environmentId === undefined
  const branches = useBranches(isLocalProject ? project.path : null, check)
  const now = useNow(NOW_TICK_MS)
  const { choice, fallback } = pickNewThreadChoice(
    { picked, project, lastChoice, defaultAccess, instances, usage, fallbackChain },
    now
  )
  const cliCommands = useCatalogCommands(choice.instanceId, environmentId === undefined)
  const dictation = useDictation()
  const workspace = effectiveWorkspace(pickedWorkspace, isLocalProject ? project : null, branches)
  const hasTools = choiceProvider(choice) !== 'opencode'
  const startsThread = !isJobCommand(text) && !opensAutomation(text, hasTools)
  const switchTo = isLocalProject && startsThread ? branchToSwitchTo(workspace, branches) : null
  const switchBlock = useSwitchBlock(isLocalProject ? project.path : null, switchTo, branches, check)

  // Switching projects drops the pick, so a project's own new thread defaults apply.
  if (projectId !== pickedFor) {
    setPickedFor(projectId)
    setPicked(null)
    setPickedWorkspace(null)
  }

  useEffect(() => {
    if (initialPrompt !== null) composerRef.current?.setText(initialPrompt)
  }, [initialPrompt])

  const handleChoiceChange = (next: ModelChoice) => {
    setPicked(next)
    if (environmentId === undefined) useProviders.getState().setLastChoice(next)
  }

  const handleStarted = (threadId: string, stay: boolean) => {
    onStarted(!stay)
    if (!stay) void navigate({ to: '/threads/$threadId', params: { threadId } })
  }

  const handleRemoteStart = async (remoteProject: Project, submission: ComposerSubmission, stay: boolean) => {
    setIsStarting(true)
    const threadId = await remoteStart(remoteProject, remoteChoice, toPrompt(submission, null))
    setIsStarting(false)
    if (threadId) handleStarted(threadId, stay)
  }

  const handleSwitchedStart = async (root: string, branch: string, submission: ComposerSubmission, stay: boolean) => {
    isSwitchingRef.current = true
    setIsSwitching(true)
    const isOnBranch = await switchForThread(root, branch)
    isSwitchingRef.current = false
    setIsSwitching(false)
    if (isOnBranch) {
      handleStarted(startThread(projectId, choice, submission).id, stay)
      return
    }
    setCheck((count) => count + 1)
    // The form takes focus again only once React has made it usable.
    requestAnimationFrame(() => composerRef.current?.focus())
  }

  // A start that can still fail, on another computer or after a branch switch, keeps the prompt in the composer.
  const handleSubmit = (submission: ComposerSubmission, stay: boolean) => {
    if (isStarting || isSwitching || isOffline) return false
    if (project && environmentId !== undefined) {
      void handleRemoteStart(project, submission, stay)
      return false
    }
    if (takeJobCommand(submission, projectId)) {
      onStarted(true)
      return true
    }
    if (takeAutomate(submission.text, hasTools, project?.path ?? null)) {
      onStarted(true)
      return true
    }
    // Even on the picked branch by the last look: the folder can have moved since.
    if (project && workspace.kind === 'checkout' && workspace.branch !== undefined) {
      if (switchBlock === null) void handleSwitchedStart(project.path, workspace.branch, submission, stay)
      return false
    }
    const thread = startThread(projectId, choice, submission, workspace)
    handleStarted(thread.id, stay)
    return true
  }

  const handleQueryChange = (next: string) => {
    setQuery(next)
    const visible = groupChoices(projectGroups(projects, environments, next))
    if (!visible.includes(selected) && visible[0] !== undefined) setProject(visible[0])
  }

  const handleArrowKey = (event: React.KeyboardEvent, isPrompt: boolean) => {
    if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return
    if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return
    // In the prompt the arrows stay the editor's once it has a second line or its completion list is open.
    if (isPrompt && (text.includes('\n') || event.currentTarget.querySelector('.cm-tooltip-autocomplete'))) return
    event.preventDefault()
    event.stopPropagation()
    setProject(moveChoice(choices, selected, event.key === 'ArrowDown' ? 1 : -1))
  }

  const handleFilterKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter') {
      event.preventDefault()
      composerRef.current?.focus()
      return
    }
    handleArrowKey(event, false)
  }

  const handleAddProject = async () => {
    const added = await pickProjectFolder()
    if (added) setProject(added.id)
  }

  const groups = projectGroups(projects, environments, query)
  const choices = groupChoices(groups)
  const selected = project?.id ?? NO_PROJECT
  const remoteChoice = picked ?? remoteProviders?.lastChoice ?? null
  const isOffline = environmentId !== undefined && !isConnected(environment?.status)
  const hasPrompt = text.trim() !== '' || (dictation.state !== 'idle' && dictation.state !== 'downloading')
  const canStart =
    hasPrompt && !dictation.isFinishing && !isStarting && !isSwitching && !isOffline && switchBlock === null
  const sendKey = sendWith === 'enter' ? '↵' : '⌘↵'
  const filesRoot = workspace.kind === 'existing' ? workspace.worktree.path : project?.path
  const listFiles = isLocalProject && filesRoot !== undefined ? () => ipc.listFiles(filesRoot) : undefined
  return (
    <div data-shortcut-context='thread' inert={isSwitching} className='flex min-h-0 flex-col'>
      <div className='flex shrink-0 items-center gap-2 border-b border-line px-4 py-2.5'>
        <span className='label text-fg2'>
          <Trans>New thread</Trans>
        </span>
        {newThreadKeys ? (
          <span className='font-mono text-[10.5px] text-muted-foreground'>{formatCombo(newThreadKeys)}</span>
        ) : null}
        <span className='ml-auto font-mono text-[11px] text-muted-foreground'>
          <Trans>Esc to close</Trans>
        </span>
      </div>
      <div
        onKeyDownCapture={(event) => handleArrowKey(event, true)}
        className='flex shrink-0 flex-col gap-2 border-b border-line px-2 pt-1 pb-2'
      >
        <Composer
          ref={composerRef}
          autoFocus
          hasActions={false}
          commands={composerEntries({
            isLocal: environmentId === undefined,
            hasSideQuestion: false,
            cli: cliCommands,
            plugins: []
          })}
          listFiles={listFiles}
          className='min-h-28'
          dictation={dictation}
          onChange={setText}
          onSubmit={handleSubmit}
        />
        {isOffline ? <EnvironmentNotice environmentId={environmentId} /> : null}
      </div>
      <div className='grid min-h-0 grid-cols-2 overflow-y-auto'>
        <div className='border-r border-line'>
          <ProjectList
            groups={groups}
            selected={selected}
            lastUsedId={lastUsedProjectId(projects)}
            threadCounts={counts}
            query={query}
            onQueryChange={handleQueryChange}
            onSelect={setProject}
            onAddProject={() => void handleAddProject()}
            onFilterKeyDown={handleFilterKeyDown}
          />
        </div>
        <ThreadOptions
          project={project}
          choice={environmentId === undefined ? choice : (remoteChoice ?? choice)}
          hasFallback={fallback !== null}
          branches={branches}
          workspace={workspace}
          switchTo={switchTo}
          switchBlock={switchBlock}
          prompt={text}
          onWorkspaceChange={setPickedWorkspace}
          onChoiceChange={handleChoiceChange}
        />
      </div>
      <div className='flex shrink-0 items-center gap-2 border-t border-line px-3 py-2.5'>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant='ghost' size='sm' className='text-fg2'>
              <PaperclipIcon />
              <Trans>Attach</Trans>
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent side='top' align='start'>
            <DropdownMenuItem onSelect={() => composerRef.current?.attach('files')}>
              <FileIcon />
              <Trans>Files…</Trans>
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => composerRef.current?.attach('folder')}>
              <FolderIcon />
              <Trans>Folder…</Trans>
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        <div className='flex-1' />
        <Button variant='outline' size='sm' disabled={!canStart} onClick={() => composerRef.current?.submit(true)}>
          <Trans>Start and stay here</Trans>
        </Button>
        <Button size='sm' disabled={!canStart} onClick={() => composerRef.current?.submit()}>
          {dictation.isFinishing ? <Spinner /> : null}
          <Trans>Start thread</Trans>
          <span className='font-mono text-[11px] opacity-60'>{sendKey}</span>
        </Button>
      </div>
    </div>
  )
}
