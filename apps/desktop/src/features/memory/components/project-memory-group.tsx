import { Trans, useLingui } from '@lingui/react/macro'
import { useEffect, useState } from 'react'
import { Link, useNavigate } from '@tanstack/react-router'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import { useProviders } from '@/features/models/store'
import { SettingsRowFrame } from '@/features/settings/components/settings-card'
import { useWorkspace } from '@/features/workspace/store'
import type { Project } from '@/features/workspace/types'
import { localProjects } from '@/features/workspace/utils'
import { timeAgo, useDateFormat } from '@/lib/dates'
import { BrainIcon } from 'lucide-react'
import { useMemory } from '../store'
import { soulFolder, soulLines } from '../tree'
import { useClosedInside } from '../use-closed-inside'
import { useSoulState } from '../use-soul-state'
import { loadVault, openProjectMemory, openSoul, writeSoul } from '../utils'

type ProjectMemoryGroupProps = { project: Project }

export const ProjectMemoryGroup = ({ project }: ProjectMemoryGroupProps) => {
  const navigate = useNavigate()
  const { t } = useLingui()
  const isEnabled = useMemory((state) => state.enabled)
  const isProjectOn = useMemory((state) => !state.disabledProjects.includes(project.id))
  const isShared = useMemory((state) => !state.privateProjects.includes(project.id))
  const setProjectEnabled = useMemory((state) => state.setProjectEnabled)
  const setProjectShared = useMemory((state) => state.setProjectShared)

  const handleShowNotes = () => void openProjectMemory(project, navigate)

  const id = `project-memory-${project.id}`
  return (
    <section className='flex flex-col gap-2'>
      <h3 className='label'>
        <Trans>Memory</Trans>
      </h3>
      <div className='settings-rows'>
        <SettingsRowFrame
          id={id}
          title={t`Use memory in this project`}
          description={
            isEnabled
              ? t`Threads here get the memory labels and tools, and the curator may save notes about this project.`
              : t`Memory is off for every project in Settings → Memory.`
          }
        >
          <Switch
            id={id}
            aria-describedby={`${id}-description`}
            disabled={!isEnabled}
            checked={isEnabled && isProjectOn}
            onCheckedChange={(checked) => setProjectEnabled(project.id, checked)}
          />
        </SettingsRowFrame>
        {isEnabled && isProjectOn && project.environmentId === undefined ? (
          <SettingsRowFrame
            id={`${id}-shared`}
            title={t`Other projects can read it`}
            description={<SharedDescription project={project} isShared={isShared} />}
          >
            <Switch
              id={`${id}-shared`}
              aria-describedby={`${id}-shared-description`}
              checked={isShared}
              onCheckedChange={(checked) => setProjectShared(project.id, checked)}
            />
          </SettingsRowFrame>
        ) : null}
        {isEnabled && isProjectOn ? <SoulRow id={`${id}-soul`} project={project} /> : null}
        <SettingsRowFrame
          id={`${id}-notes`}
          title={t`Project notes`}
          description={t`What the memory vault keeps about this project.`}
        >
          <Button id={`${id}-notes`} variant='outline' size='sm' onClick={handleShowNotes}>
            <BrainIcon data-icon='inline-start' />
            <Trans>Show its memory</Trans>
          </Button>
        </SettingsRowFrame>
      </div>
    </section>
  )
}

type SharedDescriptionProps = { project: Project; isShared: boolean }

const SharedDescription = ({ project, isShared }: SharedDescriptionProps) => {
  const inside = useClosedInside(project.path)
  const names = inside.join(', ')
  const privateIds = useMemory((state) => state.privateProjects)
  const offIds = useMemory((state) => state.disabledProjects)
  const isAnyPrivate = useWorkspace((state) =>
    localProjects(state.projects).some(({ id }) => privateIds.includes(id) && !offIds.includes(id))
  )
  const hasOpenCode = useProviders((state) =>
    state.instances.some(({ kind, enabled }) => kind === 'opencode' && enabled)
  )
  return (
    <div className='flex flex-col gap-1'>
      <p>
        <Trans>
          Agents in your other projects see what this project is, find its notes and may ask a question about it. When
          this is off, Mood Code’s memory and questions leave this project out. An agent with full access can still read
          its files on this Mac.
        </Trans>
      </p>
      {isAnyPrivate && hasOpenCode ? (
        <p>
          <Trans>While this is off for any project, OpenCode threads save nothing to memory.</Trans>
        </p>
      ) : null}
      {isShared && inside.length > 0 ? (
        <p className='text-foreground'>
          <Trans>
            Other projects cannot ask about this one now, because its folder or its Git history also holds a project
            they cannot read: {names}.
          </Trans>
        </p>
      ) : null}
    </div>
  )
}

const SoulRow = ({ id, project }: { id: string; project: Project }) => {
  const navigate = useNavigate()
  const { t } = useLingui()
  const vault = useMemory((state) => state.vault)
  const revision = useMemory((state) => state.revision)
  const { isOn, isDrafting } = useSoulState(project)

  const [now] = useState(() => Date.now())
  useDateFormat()

  useEffect(() => {
    void loadVault()
  }, [revision])

  const soul = vault?.notes.find((note) => {
    const folder = soulFolder(note.path)
    return folder !== null && vault.projects[folder]?.id === project.id
  })
  const savedAt = vault?.graph.notes.find((note) => note.path === soul?.path)?.updatedAt
  // Undo is only offered while the soul reads as that change left it, so then its thread wrote what is shown.
  const latest = vault?.changes.find((change) => change.path === soul?.path)
  const thread = useWorkspace((state) =>
    latest?.canUndo ? state.threads.find((candidate) => candidate.id === latest.threadId) : undefined
  )

  if (!isOn || vault === null) return null

  const title = thread?.title
  const { name } = project
  const when = savedAt === undefined ? null : timeAgo(savedAt, Math.max(now, savedAt))
  return (
    <SettingsRowFrame
      id={id}
      title={t`${name}’s soul`}
      description={
        soul ? (
          <div className='flex flex-col gap-1'>
            <p className='line-clamp-3 text-foreground'>{soulLines(soul.body).join(' ')}</p>
            {when === null ? null : thread ? (
              <p>
                <Trans>
                  Updated {when} by{' '}
                  <Link
                    to='/threads/$threadId'
                    params={{ threadId: thread.id }}
                    className='text-foreground underline-offset-2 hover:underline'
                  >
                    {title}
                  </Link>
                </Trans>
              </p>
            ) : (
              <p>
                <Trans>Updated {when}</Trans>
              </p>
            )}
          </div>
        ) : (
          t`What this project is, for somebody who does not have it open. It is written on its own after the first finished thread, and agents keep it up to date.`
        )
      }
    >
      <div className='flex flex-wrap items-center justify-end gap-1'>
        <Button
          id={soul ? undefined : id}
          variant={soul ? 'ghost' : 'outline'}
          size='sm'
          disabled={isDrafting}
          onClick={() => void writeSoul(project, !soul)}
        >
          {isDrafting ? <Trans>Writing…</Trans> : soul ? <Trans>Write it again</Trans> : <Trans>Write it</Trans>}
        </Button>
        {soul ? (
          <Button id={id} variant='outline' size='sm' onClick={() => openSoul(soul.path, navigate)}>
            <Trans>Open</Trans>
          </Button>
        ) : null}
      </div>
    </SettingsRowFrame>
  )
}
