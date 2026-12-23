import type { RefObject } from 'react'
import { ProjectAvatar } from '@/features/workspace/components/project-avatar'
import type { VaultView } from '../types'

type SoulAvatarsProps = { hostRef: RefObject<HTMLDivElement | null>; vault: VaultView }

// Never shown: the graph's canvas copies its pictures from here, so a project looks the same as in every list.
export const SoulAvatars = ({ hostRef, vault }: SoulAvatarsProps) => (
  <div ref={hostRef} hidden>
    {Object.entries(vault.projects).map(([folder, project]) => (
      <span key={folder} data-folder={folder}>
        <ProjectAvatar project={project} size='lg' />
      </span>
    ))}
  </div>
)
