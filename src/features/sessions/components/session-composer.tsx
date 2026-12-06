import { type Ref, useEffect } from 'react'

import { AccessPicker } from '@/features/composer/components/access-picker'
import { BranchPicker } from '@/features/composer/components/branch-picker'
import { Composer } from '@/features/composer/components/composer'
import type { ComposerHandle, ComposerSubmission } from '@/features/composer/types'
import { ModelPicker } from '@/features/models/components/model-picker'
import { useAccounts } from '@/features/models/store'
import type { ModelChoice } from '@/features/models/types'
import { useSettings } from '@/features/settings/store'
import { type AgentKind, ipc } from '@/lib/ipc'

import { SIDE_QUESTION_ENTRY } from '../constants'
import { choiceProvider, useDictation } from '../utils'

type SessionComposerProps = {
  composerRef?: Ref<ComposerHandle>
  choice: ModelChoice
  projectPath: string | null
  isRunning?: boolean
  autoFocus?: boolean
  history?: Array<string>
  sessionProvider?: AgentKind
  onChoiceChange: (choice: ModelChoice) => void
  onStartNewSession?: (choice: ModelChoice) => void
  onSubmit: (submission: ComposerSubmission) => boolean
  onStop?: () => void
}

export const SessionComposer = ({
  composerRef,
  choice,
  projectPath,
  isRunning,
  autoFocus,
  history,
  sessionProvider,
  onChoiceChange,
  onStartNewSession,
  onSubmit,
  onStop
}: SessionComposerProps) => {
  const catalog = useAccounts((state) => state.catalogs[choice.accountId])
  const isCatalogLoading = useAccounts((state) => state.catalogLoads[choice.accountId] !== undefined)
  const hasAccount = useAccounts((state) => state.accounts.some((account) => account.id === choice.accountId))
  const loadCatalog = useAccounts((state) => state.loadCatalog)

  const sendKey = useSettings((state) => (state.sendWith === 'enter' ? 'Enter' : '⌘Enter'))

  const dictation = useDictation()

  // Slash commands come from the account's catalog, which the picker would otherwise load only when opened.
  useEffect(() => {
    if (hasAccount && !catalog && !isCatalogLoading) void loadCatalog(choice.accountId)
  }, [hasAccount, catalog, isCatalogLoading, loadCatalog, choice.accountId])

  const cliCommands = (catalog?.commands ?? []).filter(
    (command) => command.name.replace(/^\//, '') !== SIDE_QUESTION_ENTRY.name
  )
  const provider = sessionProvider ?? choiceProvider(choice)
  const commands = provider === 'claude' ? [SIDE_QUESTION_ENTRY, ...cliCommands] : cliCommands
  const listFiles = projectPath ? () => ipc.listFiles(projectPath) : undefined
  return (
    <div className="flex flex-col">
      <Composer
        ref={composerRef}
        autoFocus={autoFocus}
        isRunning={isRunning}
        history={history}
        commands={commands}
        listFiles={listFiles}
        placeholder={isRunning ? `Queue a follow-up. ${sendKey} adds it to the list` : undefined}
        dictationState={dictation.state}
        dictationProgress={dictation.progress}
        onDictateStart={dictation.start}
        onDictateStop={dictation.stop}
        onSubmit={onSubmit}
        onStop={onStop}
        modelSlot={
          <ModelPicker
            value={choice}
            onChange={onChoiceChange}
            sessionProvider={sessionProvider}
            onStartNewSession={onStartNewSession}
          />
        }
      />
      <div className="flex min-w-0 items-center justify-end gap-0.5 pt-1">
        {projectPath ? <BranchPicker root={projectPath} isRunning={isRunning ?? false} /> : null}
        <AccessPicker value={choice.access} onChange={(access) => onChoiceChange({ ...choice, access })} />
      </div>
    </div>
  )
}
