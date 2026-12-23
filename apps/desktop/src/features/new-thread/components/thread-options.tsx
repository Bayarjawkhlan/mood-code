import { Trans, useLingui } from '@lingui/react/macro'
import type { ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { AccessPicker } from '@/features/composer/components/access-picker'
import { EnvironmentPicker } from '@/features/environments/components/environment-picker'
import { RemoteModelPicker } from '@/features/environments/components/remote-model-picker'
import { useEnvironment, useEnvironments } from '@/features/environments/store'
import { ModelPicker } from '@/features/models/components/model-picker'
import type { ModelChoice } from '@/features/models/types'
import { choiceProvider } from '@/features/threads/utils'
import { useWorkspace } from '@/features/workspace/store'
import type { Project } from '@/features/workspace/types'
import { CheckoutField } from '@/features/worktrees/components/checkout-field'
import type { SwitchBlock, WorkspaceChoice } from '@/features/worktrees/types'
import type { GitBranches } from '@/lib/ipc'
import { ChevronDownIcon, LaptopIcon, ServerIcon } from 'lucide-react'

type ThreadOptionsProps = {
  project: Project | null
  choice: ModelChoice
  hasFallback: boolean
  branches: GitBranches | null
  workspace: WorkspaceChoice
  switchTo: string | null
  switchBlock: SwitchBlock | null
  prompt: string
  onWorkspaceChange: (value: WorkspaceChoice) => void
  onChoiceChange: (choice: ModelChoice) => void
}

export const ThreadOptions = ({
  project,
  choice,
  hasFallback,
  branches,
  workspace,
  switchTo,
  switchBlock,
  prompt,
  onWorkspaceChange,
  onChoiceChange
}: ThreadOptionsProps) => {
  const environmentId = project?.environmentId
  const environment = useEnvironment(environmentId)
  const hasEnvironments = useEnvironments((state) => state.environments.length > 0)
  const updateProject = useWorkspace((state) => state.updateProject)

  const isLocalProject = project !== null && environmentId === undefined
  const canPickRunsOn = isLocalProject && workspace.kind === 'checkout' && hasEnvironments
  return (
    <div className='flex min-w-0 flex-col gap-3.5 p-4'>
      {isLocalProject ? (
        <OptionField label={<Trans>Checkout</Trans>}>
          <CheckoutField
            projectId={project.id}
            root={project.path}
            branches={branches}
            value={workspace}
            switchTo={switchTo}
            switchBlock={switchBlock}
            prompt={prompt}
            onChange={onWorkspaceChange}
          />
        </OptionField>
      ) : null}
      <div className='picker-fields flex flex-col gap-3.5'>
        <OptionField label={<Trans>Run on</Trans>}>
          {canPickRunsOn ? (
            <EnvironmentPicker
              value={project.lastRunsOn ?? null}
              agent={choiceProvider(choice)}
              onChange={(next) => updateProject(project.id, { lastRunsOn: next ?? undefined })}
            />
          ) : (
            <Button variant='outline' disabled>
              {environmentId === undefined ? <LaptopIcon /> : <ServerIcon />}
              <span>
                {environmentId === undefined ? <Trans>This Mac</Trans> : (environment?.name ?? environmentId)}
              </span>
              <ChevronDownIcon />
            </Button>
          )}
        </OptionField>
        <OptionField label={<Trans>Agent</Trans>}>
          {environmentId === undefined ? (
            <ModelPicker value={choice} onChange={onChoiceChange} />
          ) : (
            <RemoteModelPicker environmentId={environmentId} value={choice} onChange={onChoiceChange} />
          )}
          {hasFallback && environmentId === undefined ? (
            <p className='text-xs text-muted-foreground'>
              <Trans>
                The usual account is out of usage, so this thread starts on the first account in the fallback chain with
                room.
              </Trans>
            </p>
          ) : null}
        </OptionField>
        <OptionField label={<Trans>Access</Trans>}>
          <AccessPicker value={choice.access} onChange={(access) => onChoiceChange({ ...choice, access })} />
        </OptionField>
      </div>
      <DefaultsNote project={project} />
    </div>
  )
}

const OptionField = ({ label, children }: { label: ReactNode; children: ReactNode }) => (
  <div className='flex flex-col gap-1.5'>
    <span className='label'>{label}</span>
    {children}
  </div>
)

const DefaultsNote = ({ project }: { project: Project | null }) => {
  const { t } = useLingui()

  const name = project?.name ?? ''
  const text = !project
    ? t`The agent works in an empty scratch folder made for this thread.`
    : project.threadDefaults
      ? t`Defaults come from ${name}’s project settings.`
      : t`Defaults come from your last pick and Settings → Threads.`
  return <p className='text-xs text-muted-foreground'>{text}</p>
}
