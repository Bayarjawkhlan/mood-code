import { useRef, useState } from 'react'

import { useLingui } from '@lingui/react/macro'
import type {
  AccessLevel,
  AutomationDraft,
  AutomationPlace,
  AutomationWorkspace,
  EnvironmentChoice,
  ProviderView
} from '@mood-code/protocol'

import { GroupCard } from '@/components/grouped'
import { Icon } from '@/components/icon'
import { ProjectIcon } from '@/components/project-icon'
import { request } from '@/connection/session'
import { MenuValue, Setting } from '@/features/jobs/form-parts'
import { confirmFullAccess } from '@/features/security/confirm-full-access'
import { ACCESS_LEVELS } from '@/features/settings/access-levels'
import { ModelMenu } from '@/features/threads/model-menu'
import { useThreads } from '@/stores/threads'
import { useTheme } from '@/theme/use-theme'

type Draft = Omit<AutomationDraft, 'triggers'>

type Props = {
  draft: Draft
  environments: readonly EnvironmentChoice[]
  providers: readonly ProviderView[]
  onChange: (patch: Partial<Draft>) => void
}

const NO_FOLDER = 'none'
const OWN_FOLDER = 'own'
const PROJECT = 'project:'
const HERE = 'here'

const placeId = (place: AutomationPlace) => {
  switch (place.type) {
    case 'noFolder':
      return NO_FOLDER
    case 'folder':
      return OWN_FOLDER
    case 'project':
      return PROJECT + place.projectId
  }
}

export function WhereFields({ draft, environments, providers, onChange }: Props) {
  const theme = useTheme()
  const { t } = useLingui()
  const projects = useThreads((state) => state.projects)
  const { place, workspace, runsOn, choice, access } = draft
  // A folder without a project can only be picked on the desktop, so the one it came with stays on offer.
  const [folder] = useState(place.type === 'folder' ? place : null)
  const asks = useRef(0)
  const project = place.type === 'project' ? projects.find(({ id }) => id === place.projectId) : undefined
  const offered = projects.filter(
    (one) => !one.environmentName && ((!one.archived && !one.hidden) || one.id === project?.id)
  )

  const choosePlace = (id: string) => {
    const ticket = ++asks.current
    if (id === placeId(place)) return
    if (id === NO_FOLDER) return onChange({ place: { type: 'noFolder' }, workspace: 'none' })
    if (id === OWN_FOLDER && folder) return onChange({ place: folder, workspace: 'checkout' })
    const projectId = id.slice(PROJECT.length)
    // Only the desktop knows whether the project has Git, which a worktree needs.
    onChange({ place: { type: 'project', projectId }, workspace: workspace === 'none' ? 'checkout' : workspace })
    request({ type: 'newAutomationDraft', projectId }).then(
      ({ draft: usual }) => {
        if (ticket === asks.current) onChange({ workspace: usual.workspace })
      },
      () => undefined
    )
  }

  const chooseWorkspace = (id: string) => {
    asks.current++
    onChange({ workspace: id as AutomationWorkspace })
  }

  const chooseAccess = async (next: AccessLevel) => {
    if (next === access) return
    const isAllowed =
      next !== 'full' ||
      (await confirmFullAccess(
        t`Give this automation full access?`,
        t`Its agent will run commands and change files without asking, also while nobody is there.`
      ))
    if (isAllowed) onChange({ access: next })
  }

  const level = ACCESS_LEVELS.find((candidate) => candidate.value === access)
  const computers = environments.filter((one) => one.canRun || one.environmentId === runsOn)
  const computerName = (one: EnvironmentChoice) => one.name || t`This computer`
  const computer = environments.find((one) => one.environmentId === runsOn)
  return (
    <GroupCard>
      <Setting
        label={t`Works in`}
        hint={place.type === 'noFolder' ? t`Each run gets a new empty folder.` : undefined}
        separator
        trailing={
          <MenuValue
            label={t`Works in`}
            value={project?.name ?? (place.type === 'folder' ? place.path : t`No project`)}
            leading={project ? <ProjectIcon project={project} size={14} /> : null}
            options={[
              { id: NO_FOLDER, label: t`No project` },
              ...(folder ? [{ id: OWN_FOLDER, label: folder.path }] : []),
              ...offered.map((one) => ({ id: PROJECT + one.id, label: one.name }))
            ]}
            selected={placeId(place)}
            onChoose={choosePlace}
          />
        }
      />
      {place.type === 'noFolder' ? null : (
        <Setting
          label={t`Each run`}
          hint={workspace === 'checkout' ? t`It sees and changes the same files you work on.` : undefined}
          separator
          trailing={
            <MenuValue
              label={t`Each run`}
              value={workspace === 'worktree' ? t`In a new worktree` : t`In the project’s folder`}
              options={[
                { id: 'worktree', label: t`In a new worktree` },
                { id: 'checkout', label: t`In the project’s folder` }
              ]}
              selected={workspace}
              onChoose={chooseWorkspace}
            />
          }
        />
      )}
      {environments.length > 1 || runsOn !== null ? (
        <Setting
          label={t`Runs on`}
          hint={computer && !computer.connected ? t`That computer is offline, so a run then is skipped.` : undefined}
          separator
          trailing={
            <MenuValue
              label={t`Runs on`}
              value={computer ? computerName(computer) : t`A computer that is gone`}
              options={computers.map((one) => ({ id: one.environmentId ?? HERE, label: computerName(one) }))}
              selected={runsOn ?? HERE}
              onChoose={(id) => onChange({ runsOn: id === HERE ? null : id })}
            />
          }
        />
      ) : null}
      <Setting
        label={t`Agent`}
        separator
        trailing={
          <ModelMenu
            title={t`Agent and model`}
            quiet
            providers={providers}
            pick={choice}
            onPick={(pick) => onChange({ choice: pick })}
          />
        }
      />
      <Setting
        label={t`Access`}
        hint={level ? t(level.description) : undefined}
        trailing={
          <MenuValue
            label={t`Access`}
            value={level ? t(level.label) : access}
            leading={<Icon name='shield' size={14} color={access === 'full' ? theme.warning : theme.textSecondary} />}
            options={ACCESS_LEVELS.map((one) => ({ id: one.value, label: t(one.label) }))}
            selected={access}
            onChoose={(id) => void chooseAccess(id as AccessLevel)}
          />
        }
      />
    </GroupCard>
  )
}
