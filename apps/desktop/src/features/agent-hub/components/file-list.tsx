import { Trans, useLingui } from '@lingui/react/macro'
import type { ReactNode } from 'react'
import { baseName, parentFolder } from '@/features/files/paths'
import { shortPath } from '@/features/skills/filter'
import { ProjectAvatar } from '@/features/workspace/components/project-avatar'
import { useWorkspace } from '@/features/workspace/store'
import type { FileGroup, HubFile } from '@/lib/ipc'
import { cn } from '@/lib/utils'
import { FileIcon } from 'lucide-react'
import { useHub } from '../store'
import { openHubFile } from '../utils'
import { AgentTags } from './agent-tag'

const GroupTitle = ({ group }: { group: FileGroup }) => {
  const agentId = group.kind.type === 'agent' ? group.kind.agent : null
  const name = useHub((state) => state.agents?.agents.find((agent) => agent.id === agentId)?.name ?? null)

  switch (group.kind.type) {
    case 'shared':
      return <Trans>Shared</Trans>
    case 'profiles':
      return <Trans>Claude profiles</Trans>
    case 'agentHome':
      return <Trans>Agent home files</Trans>
    case 'projects':
      return <Trans>Projects</Trans>
    case 'agent':
      return name ?? group.kind.agent
  }
}

const FileMark = ({ file }: { file: HubFile }) => {
  const project = useWorkspace((state) => state.projects.find((candidate) => candidate.id === file.project?.id) ?? null)

  if (file.project) return <ProjectAvatar project={project} size='sm' />
  return <FileIcon className='size-3.5 shrink-0 text-muted-foreground' />
}

type FileListProps = {
  groups: ReadonlyArray<FileGroup>
  detail?: (file: HubFile) => ReactNode
  groupCount?: (group: FileGroup) => ReactNode
  onCreate?: (file: HubFile) => void
}

export const FileList = ({ groups, detail, groupCount, onCreate }: FileListProps) => {
  const openPath = useHub((state) => state.open?.path ?? null)
  const home = useHub((state) => state.agents?.home ?? '')

  if (groups.length === 0) {
    return (
      <p className='px-4 py-6 text-center text-[12.5px] text-muted-foreground'>
        <Trans>No files here.</Trans>
      </p>
    )
  }

  return (
    <div className='flex flex-col gap-4 px-2 py-3'>
      {groups.map((group) => {
        const existing = group.files.filter((file) => file.exists).length
        const isMany = group.kind.type === 'profiles' || group.kind.type === 'agentHome'
        return (
          <section key={JSON.stringify(group.kind)} className='flex flex-col gap-0.5'>
            <div className='flex items-center gap-2 px-2'>
              <h3 className='text-[13px] font-medium'>
                <GroupTitle group={group} />
              </h3>
              <AgentTags ids={group.files.flatMap((file) => file.readers)} />
              <span className='flex-1' />
              <span className='font-mono text-[11px] text-muted-foreground'>
                {groupCount ? groupCount(group) : <Trans>{existing} files</Trans>}
              </span>
            </div>
            {group.folder ? (
              <span className='px-2 pb-1 font-mono text-[11px] text-muted-foreground'>
                {shortPath(group.folder, home)}
              </span>
            ) : null}
            <ul className='flex flex-col gap-0.5'>
              {group.files.map((file) =>
                file.exists ? (
                  <li key={file.path}>
                    <button
                      type='button'
                      aria-current={file.path === openPath ? 'true' : undefined}
                      onClick={() => openHubFile(file.path)}
                      className={cn(
                        'flex h-8 w-full min-w-0 items-center gap-2 rounded-sm px-2 text-left text-[13px] text-fg2 focus-ring hover:bg-raise hover:text-foreground',
                        file.path === openPath && 'bg-raise text-foreground'
                      )}
                    >
                      <FileMark file={file} />
                      <span className='truncate'>{baseName(file.path)}</span>
                      {isMany ? (
                        <span className='min-w-0 truncate font-mono text-[11px] text-muted-foreground'>
                          {shortPath(parentFolder(file.path), home)}
                        </span>
                      ) : null}
                      <span className='flex-1' />
                      {file.pointer ? (
                        <span className='shrink-0 font-mono text-[11px] text-muted-foreground'>→ {file.pointer}</span>
                      ) : null}
                      {detail?.(file)}
                    </button>
                  </li>
                ) : (
                  <MissingRow key={file.path} file={file} isMany={isMany} home={home} onCreate={onCreate} />
                )
              )}
            </ul>
          </section>
        )
      })}
    </div>
  )
}

type MissingRowProps = { file: HubFile; isMany: boolean; home: string; onCreate?: (file: HubFile) => void }

const MissingRow = ({ file, isMany, home, onCreate }: MissingRowProps) => {
  const { t } = useLingui()

  const name = baseName(file.path)
  return (
    <li className='flex h-8 items-center gap-2 rounded-sm border border-dashed border-line2 px-2 text-[13px] text-muted-foreground'>
      <FileIcon className='size-3.5 shrink-0' />
      <span className='truncate'>{baseName(file.path)}</span>
      {isMany ? (
        <span className='min-w-0 truncate font-mono text-[11px]'>{shortPath(parentFolder(file.path), home)}</span>
      ) : null}
      <span className='flex-1' />
      <span className='font-mono text-[11px] text-warn'>
        <Trans>missing</Trans>
      </span>
      {onCreate ? (
        <button
          type='button'
          aria-label={t`Create ${name}`}
          onClick={() => onCreate(file)}
          className='rounded-sm px-1 text-[12px] text-foreground focus-ring hover:bg-raise'
        >
          <Trans>Create</Trans>
        </button>
      ) : null}
    </li>
  )
}
