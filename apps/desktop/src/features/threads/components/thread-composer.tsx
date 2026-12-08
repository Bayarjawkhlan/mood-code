import { useLingui } from '@lingui/react/macro'
import { useEffect, useRef, useState } from 'react'
import type { ReactNode, Ref } from 'react'
import { AccessPicker } from '@/features/composer/components/access-picker'
import { BranchSwitcher } from '@/features/composer/components/branch-switcher'
import { Composer } from '@/features/composer/components/composer'
import type { ComposerHandle, ComposerSnippet, ComposerSubmission } from '@/features/composer/types'
import { EnvironmentPicker } from '@/features/environments/components/environment-picker'
import { RemoteModelPicker } from '@/features/environments/components/remote-model-picker'
import { baseName } from '@/features/files/paths'
import { OpenIdeWindowButton } from '@/features/ide-window/components/open-ide-window-button'
import { ModelPicker } from '@/features/models/components/model-picker'
import { useCapabilities, useProviders } from '@/features/models/store'
import type { ModelChoice } from '@/features/models/types'
import { fillPlaceholders, savedPromptsFor } from '@/features/saved-prompts/library'
import { useSavedPrompts } from '@/features/saved-prompts/store'
import { placeholderValues } from '@/features/saved-prompts/utils'
import { useSettings } from '@/features/settings/store'
import { useWorkspace } from '@/features/workspace/store'
import { ipc } from '@/lib/ipc'
import type { AgentKind } from '@/lib/ipc'
import { cn } from '@/lib/utils'
import { FolderIcon } from 'lucide-react'
import { COMPACT_COMPOSER_PX, SIDE_QUESTION_ENTRY } from '../constants'
import { choiceProvider, useDictation, useIsFolderBusy } from '../utils'
import { CacheCountdown } from './cache-countdown'

type ThreadComposerProps = {
  composerRef?: Ref<ComposerHandle>
  choice: ModelChoice
  projectId: string | null
  projectPath: string | null
  isRunning?: boolean
  threadId?: string
  // Hidden rather than unmounted while the Questions panel takes its place, so the draft survives.
  isHidden?: boolean
  autoFocus?: boolean
  history?: Array<string>
  threadProvider?: AgentKind
  // Set for a thread or draft on another computer: its agents and models come from there.
  environmentId?: string
  // Where this Mac's thread runs its turns; undefined hides the picker (a remote thread, or no project).
  runsOn?: string | null
  onRunsOnChange?: (environmentId: string | null) => void
  // Takes the folder label's place: the new-thread page's current checkout or new worktree choice.
  workspaceSlot?: ReactNode
  onChoiceChange: (choice: ModelChoice) => void
  onStartNewThread?: (choice: ModelChoice) => void
  onSubmit: (submission: ComposerSubmission) => boolean
  onStop?: () => void
}

export const ThreadComposer = ({
  composerRef,
  choice,
  projectId,
  projectPath,
  isRunning,
  threadId,
  isHidden = false,
  autoFocus,
  history,
  threadProvider,
  environmentId,
  runsOn,
  onRunsOnChange,
  workspaceSlot,
  onChoiceChange,
  onStartNewThread,
  onSubmit,
  onStop
}: ThreadComposerProps) => {
  const { t } = useLingui()

  const catalog = useProviders((state) => state.catalogs[choice.instanceId])
  const isCatalogLoading = useProviders((state) => state.catalogLoads[choice.instanceId] !== undefined)
  const hasInstance = useProviders(
    (state) => environmentId === undefined && state.instances.some((instance) => instance.id === choice.instanceId)
  )
  const loadCatalog = useProviders((state) => state.loadCatalog)
  const capabilities = useCapabilities(threadProvider ?? choiceProvider(choice))
  const isFolderBusy = useIsFolderBusy(projectPath)
  // A thread without a project works in its scratch folder, whose path is its location key.
  const locationKey = useWorkspace((state) =>
    projectPath === null
      ? null
      : (state.projects.find((project) => project.path === projectPath && project.environmentId === undefined)?.id ??
        projectPath)
  )

  const sendKey = useSettings((state) => (state.sendWith === 'enter' ? 'Enter' : '⌘Enter'))
  const savedPrompts = useSettings((state) => state.savedPrompts)
  const editSavedPrompt = useSavedPrompts((state) => state.edit)

  const dictation = useDictation()
  const rootRef = useRef<HTMLDivElement>(null)
  const [isCompact, setIsCompact] = useState(false)

  useEffect(() => {
    const root = rootRef.current
    if (!root) return
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setIsCompact(entry.contentRect.width < COMPACT_COMPOSER_PX)
    })
    observer.observe(root)
    return () => observer.disconnect()
  }, [])

  // Slash commands come from the instance's catalog, which the picker would otherwise load only when opened.
  useEffect(() => {
    if (hasInstance && !catalog && !isCatalogLoading) void loadCatalog(choice.instanceId)
  }, [hasInstance, catalog, isCatalogLoading, loadCatalog, choice.instanceId])

  const cliCommands = (environmentId === undefined ? (catalog?.commands ?? []) : []).filter(
    (command) => command.name.replace(/^\//, '') !== SIDE_QUESTION_ENTRY.name
  )
  const commands =
    capabilities?.sideQuestion && environmentId === undefined ? [SIDE_QUESTION_ENTRY, ...cliCommands] : cliCommands
  const listFiles = projectPath ? () => ipc.listFiles(projectPath) : undefined
  const snippets = savedPromptsFor(savedPrompts, 'prompt', projectId).map((prompt): ComposerSnippet => ({
    name: prompt.name,
    preview: prompt.text.split('\n')[0] ?? '',
    resolve: () => fillPlaceholders(prompt.text, placeholderValues(projectPath))
  }))
  return (
    <div ref={rootRef} className={cn('flex min-w-0 flex-col', isHidden && 'hidden')}>
      <Composer
        ref={composerRef}
        autoFocus={autoFocus}
        isRunning={isRunning}
        history={history}
        commands={commands}
        snippets={snippets}
        listFiles={listFiles}
        placeholder={isRunning ? t`Queue a follow-up. ${sendKey} adds it to the list` : undefined}
        dictationState={dictation.state}
        dictationProgress={dictation.progress}
        onDictateStart={dictation.start}
        onDictateStop={dictation.stop}
        onSubmit={onSubmit}
        onStop={onStop}
        onSaveAsPrompt={(text) => editSavedPrompt({ prompt: null, draft: { kind: 'prompt', text } })}
        modelSlot={
          environmentId === undefined ? (
            <ModelPicker
              value={choice}
              onChange={onChoiceChange}
              threadProvider={threadProvider}
              onStartNewThread={onStartNewThread}
              isCompact={isCompact}
            />
          ) : (
            <RemoteModelPicker
              environmentId={environmentId}
              value={choice}
              onChange={onChoiceChange}
              threadProvider={threadProvider}
            />
          )
        }
      />
      <div className='flex min-w-0 items-center gap-0.5 pt-1'>
        {runsOn !== undefined && onRunsOnChange ? (
          <EnvironmentPicker
            value={runsOn}
            agent={threadProvider ?? choiceProvider(choice)}
            isRunning={isRunning}
            isCompact={isCompact}
            onChange={onRunsOnChange}
          />
        ) : null}
        {projectPath && locationKey && environmentId === undefined ? (
          <div className='flex min-w-0 items-center gap-1 pl-2 text-xs text-muted-foreground'>
            {workspaceSlot ?? (
              <>
                <FolderIcon className='size-3.5 shrink-0' />
                {isCompact ? null : <span className='truncate'>{baseName(projectPath)}</span>}
              </>
            )}
            <OpenIdeWindowButton locationKey={locationKey} />
          </div>
        ) : null}
        {threadId === undefined ? null : <CacheCountdown threadId={threadId} />}
        <div className='flex-1' />
        {projectPath ? <BranchSwitcher root={projectPath} isBusy={isFolderBusy} isCompact={isCompact} /> : null}
        <AccessPicker
          value={choice.access}
          onChange={(access) => onChoiceChange({ ...choice, access })}
          isCompact={isCompact}
        />
      </div>
    </div>
  )
}
