import { Trans, useLingui } from '@lingui/react/macro'
import { useEffect, useRef, useState } from 'react'
import type { Ref } from 'react'
import { AccessPicker } from '@/features/composer/components/access-picker'
import { BranchSwitcher } from '@/features/composer/components/branch-switcher'
import { Composer } from '@/features/composer/components/composer'
import type { ComposerHandle, ComposerSubmission } from '@/features/composer/types'
import { EnvironmentPicker } from '@/features/environments/components/environment-picker'
import { RemoteModelPicker } from '@/features/environments/components/remote-model-picker'
import { useEnvironment, useEnvironments } from '@/features/environments/store'
import { baseName } from '@/features/files/paths'
import { projectOfThread, takeJobCommand } from '@/features/jobs/utils'
import { ModelPicker } from '@/features/models/components/model-picker'
import { useCapabilities } from '@/features/models/store'
import type { ModelChoice } from '@/features/models/types'
import { takeAutomate } from '@/features/schedules/utils'
import { useSettings } from '@/features/settings/store'
import type { OfferPrompts } from '@/features/suggested-prompts/types'
import { offerPrompts } from '@/features/suggested-prompts/utils'
import { PluginStatusItems } from '@/features/user-plugins/components/plugin-status-items'
import { usePluginPrompts } from '@/features/user-plugins/prompts'
import { useDictation } from '@/features/voice/dictation'
import { ipc } from '@/lib/ipc'
import type { AgentKind } from '@/lib/ipc'
import { cn } from '@/lib/utils'
import { EyeIcon, FolderIcon, LaptopIcon, ServerIcon } from 'lucide-react'
import { AUTOMATE_ENTRY, COMPACT_COMPOSER_PX, JOB_ENTRY, SIDE_QUESTION_ENTRY } from '../constants'
import { choiceProvider, isSessionOpen, useCatalogCommands, useIsFolderBusy } from '../utils'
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
  isReadOnly?: boolean
  // Where this Mac's thread runs its turns; undefined hides the picker (a remote thread, or no project).
  runsOn?: string | null
  onRunsOnChange?: (environmentId: string | null) => void
  // Lines the prompt up with the ledger above it; the statusline under it always spans the full width.
  columnClassName?: string
  className?: string
  onChoiceChange: (choice: ModelChoice) => void
  onStartNewThread?: (choice: ModelChoice) => void
  onSubmit: (submission: ComposerSubmission, isOtherWay: boolean) => boolean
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
  isReadOnly,
  runsOn,
  onRunsOnChange,
  columnClassName,
  className,
  onChoiceChange,
  onStartNewThread,
  onSubmit,
  onStop
}: ThreadComposerProps) => {
  const { t } = useLingui()

  const capabilities = useCapabilities(threadProvider ?? choiceProvider(choice))
  const isFolderBusy = useIsFolderBusy(projectPath)
  const remoteEnvironment = useEnvironment(environmentId)
  const hasEnvironments = useEnvironments((state) => state.environments.length > 0)

  const sendKey = useSettings((state) => (state.sendWith === 'enter' ? 'Enter' : '⌘Enter'))

  // Another computer keeps its own queue, so a message there always waits.
  const sendsNow = useSettings((state) => state.enterWhileWorking === 'now') && environmentId === undefined

  const cliCommands = useCatalogCommands(choice.instanceId, environmentId === undefined)
  const pluginPrompts = usePluginPrompts()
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

  // The other computer handles its own `/` commands.
  const isLocal = environmentId === undefined
  const commands = [
    ...(isLocal && hasSideQuestion && capabilities?.sideQuestion ? [SIDE_QUESTION_ENTRY] : []),
    ...(isLocal ? [AUTOMATE_ENTRY, JOB_ENTRY] : []),
    ...cliCommands,
    ...pluginPrompts
  ]
  const handleSubmit = (submission: ComposerSubmission, isOtherWay: boolean) => {
    if (isLocal && takeJobCommand(submission, projectOfThread(threadId))) return true
    const hasTools = (threadProvider ?? choiceProvider(choice)) !== 'opencode' && !runsOn
    return (isLocal && takeAutomate(submission.text, hasTools, projectPath)) || onSubmit(submission, isOtherWay)
  }

  const handleOffer: OfferPrompts = (onChange) =>
    threadId === undefined ? null : offerPrompts(threadId, isSessionOpen(threadId), onChange)

  const runningPlaceholder = sendsNow
    ? t`${sendKey} stops the turn and sends right away`
    : t`Queue a follow-up. ${sendKey} adds it to the list`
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
          draftKey={threadId}
          commands={commands}
          listFiles={listFiles}
          placeholder={isRunning ? runningPlaceholder : placeholder}
          sendsNow={sendsNow}
          isHidden={isHidden}
          dictation={dictation}
          offerPrompts={handleOffer}
          onSubmit={handleSubmit}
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
          <StatuslineCell isPadded>
            <FolderIcon aria-label={t`Project`} />
            {isCompact ? null : <span className='truncate'>{baseName(projectPath)}</span>}
          </StatuslineCell>
        ) : null}
        {projectPath ? (
          <StatuslineCell>
            <BranchSwitcher root={projectPath} isBusy={isFolderBusy} isCompact={isCompact} />
          </StatuslineCell>
        ) : null}
        {isReadOnly ? (
          <StatuslineCell isPadded>
            <EyeIcon aria-label={isCompact ? t`Can only read` : undefined} />
            {isCompact ? null : <Trans>Can only read</Trans>}
          </StatuslineCell>
        ) : (
          <StatuslineCell>
            <AccessPicker
              value={choice.access}
              onChange={(access) => onChoiceChange({ ...choice, access })}
              isCompact={isCompact}
            />
          </StatuslineCell>
        )}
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
        <PluginStatusItems />
      </div>
    </div>
  )
}
