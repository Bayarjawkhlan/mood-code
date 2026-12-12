import { Trans, useLingui } from '@lingui/react/macro'
import { useEffect, useRef, useState } from 'react'
import type { ReactNode, Ref } from 'react'
import { AccessPicker } from '@/features/composer/components/access-picker'
import { BranchSwitcher } from '@/features/composer/components/branch-switcher'
import { Composer } from '@/features/composer/components/composer'
import type { ComposerHandle, ComposerSubmission } from '@/features/composer/types'
import { EnvironmentPicker } from '@/features/environments/components/environment-picker'
import { RemoteModelPicker } from '@/features/environments/components/remote-model-picker'
import { useEnvironment, useEnvironments } from '@/features/environments/store'
import { baseName } from '@/features/files/paths'
import { ModelPicker } from '@/features/models/components/model-picker'
import { useCapabilities, useProviders } from '@/features/models/store'
import type { ModelChoice } from '@/features/models/types'
import { useSettings } from '@/features/settings/store'
import { ipc } from '@/lib/ipc'
import type { AgentKind } from '@/lib/ipc'
import { cn } from '@/lib/utils'
import { FolderIcon, LaptopIcon, ServerIcon } from 'lucide-react'
import { COMPACT_COMPOSER_PX, SIDE_QUESTION_ENTRY } from '../constants'
import { choiceProvider, useDictation, useIsFolderBusy } from '../utils'
import { CacheCountdown } from './cache-countdown'
import { StatuslineCell, TurnStats } from './statusline'

type ThreadComposerProps = {
  composerRef?: Ref<ComposerHandle>
  choice: ModelChoice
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
  hasSideQuestion?: boolean
  placeholder?: string
  // Where this Mac's thread runs its turns; undefined hides the picker (a remote thread, or no project).
  runsOn?: string | null
  onRunsOnChange?: (environmentId: string | null) => void
  // Takes the folder label's place: the new-thread page's current checkout or new worktree choice.
  workspaceSlot?: ReactNode
  // Lines the prompt up with the ledger above it; the statusline under it always spans the full width.
  columnClassName?: string
  className?: string
  onChoiceChange: (choice: ModelChoice) => void
  onStartNewThread?: (choice: ModelChoice) => void
  onSubmit: (submission: ComposerSubmission) => boolean
  onStop?: () => void
}

export const ThreadComposer = ({
  composerRef,
  choice,
  projectPath,
  isRunning,
  threadId,
  isHidden = false,
  autoFocus,
  history,
  threadProvider,
  environmentId,
  hasSideQuestion = true,
  placeholder,
  runsOn,
  onRunsOnChange,
  workspaceSlot,
  columnClassName,
  className,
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
  const remoteEnvironment = useEnvironment(environmentId)
  const hasEnvironments = useEnvironments((state) => state.environments.length > 0)

  const sendKey = useSettings((state) => (state.sendWith === 'enter' ? 'Enter' : '⌘Enter'))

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
    hasSideQuestion && capabilities?.sideQuestion && environmentId === undefined
      ? [SIDE_QUESTION_ENTRY, ...cliCommands]
      : cliCommands
  const listFiles = projectPath ? () => ipc.listFiles(projectPath) : undefined
  const remoteName = remoteEnvironment?.name ?? t`Other computer`
  return (
    <div ref={rootRef} className={cn('flex min-w-0 flex-col', className)}>
      <div className={cn(columnClassName, isHidden && 'hidden')}>
        <Composer
          ref={composerRef}
          autoFocus={autoFocus}
          isRunning={isRunning}
          history={history}
          commands={commands}
          listFiles={listFiles}
          placeholder={isRunning ? t`Queue a follow-up. ${sendKey} adds it to the list` : placeholder}
          dictationState={dictation.state}
          dictationProgress={dictation.progress}
          onDictateStart={dictation.start}
          onDictateStop={dictation.stop}
          onSubmit={onSubmit}
          onStop={onStop}
        />
      </div>
      <div className='statusline'>
        <StatuslineCell>
          {environmentId === undefined ? (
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
          )}
        </StatuslineCell>
        {projectPath && environmentId === undefined ? (
          <StatuslineCell isPadded={workspaceSlot === undefined}>
            {workspaceSlot ?? (
              <>
                <FolderIcon aria-label={t`Project`} />
                {isCompact ? null : <span className='truncate'>{baseName(projectPath)}</span>}
              </>
            )}
          </StatuslineCell>
        ) : null}
        {projectPath ? (
          <StatuslineCell>
            <BranchSwitcher root={projectPath} isBusy={isFolderBusy} isCompact={isCompact} />
          </StatuslineCell>
        ) : null}
        <StatuslineCell>
          <AccessPicker
            value={choice.access}
            onChange={(access) => onChoiceChange({ ...choice, access })}
            isCompact={isCompact}
          />
        </StatuslineCell>
        {threadId === undefined ? null : <CacheCountdown threadId={threadId} />}
        {environmentId !== undefined ? (
          <StatuslineCell isPadded>
            <ServerIcon aria-hidden />
            {isCompact ? null : <span className='truncate'>{remoteName}</span>}
          </StatuslineCell>
        ) : runsOn !== undefined && onRunsOnChange && hasEnvironments ? (
          <StatuslineCell>
            <EnvironmentPicker
              value={runsOn}
              agent={threadProvider ?? choiceProvider(choice)}
              isRunning={isRunning}
              isCompact={isCompact}
              onChange={onRunsOnChange}
            />
          </StatuslineCell>
        ) : isCompact ? null : (
          <StatuslineCell isPadded>
            <LaptopIcon aria-hidden />
            <span className='truncate'>
              <Trans>This Mac</Trans>
            </span>
          </StatuslineCell>
        )}
        <div className='flex-1' />
        {threadId === undefined ? null : <TurnStats threadId={threadId} />}
      </div>
    </div>
  )
}
