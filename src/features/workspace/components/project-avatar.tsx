import { cn } from '@/lib/utils'

import { PROJECT_ICONS } from '../constants'
import type { Project } from '../types'
import { projectColor, projectShortName, projectTileStyle, useProjectImageUrl } from '../utils'

const SIZES = {
  xs: 'size-3.5 rounded-[3px] text-[7px]',
  sm: 'size-4 rounded text-[8px]',
  md: 'size-5 rounded-[5px] text-[9px]',
  lg: 'size-7 rounded-md text-[11px]'
} as const

const THREE_LETTER_SIZES = {
  xs: 'text-[5.5px]',
  sm: 'text-[6.5px]',
  md: 'text-[7.5px]',
  lg: 'text-[9px]'
} as const satisfies Record<keyof typeof SIZES, string>

type ProjectAvatarProps = {
  project: Project | null
  size?: keyof typeof SIZES
  showInitials?: boolean
  className?: string
}

export const ProjectAvatar = ({ project, size = 'sm', showInitials = false, className }: ProjectAvatarProps) => {
  const imageUrl = useProjectImageUrl(showInitials ? null : project)

  const base = cn(
    'inline-flex shrink-0 items-center justify-center overflow-hidden select-none',
    SIZES[size],
    className
  )

  if (!project) {
    return <span aria-hidden className={cn(base, 'border border-dashed border-muted-foreground/50')} />
  }
  const tile = projectTileStyle(projectColor(project))
  const chosen = showInitials ? undefined : PROJECT_ICONS.find((option) => option.id === project.icon)
  if (chosen) {
    const Icon = chosen.icon
    return (
      <span aria-hidden className={base} style={tile}>
        <Icon className="size-[70%]" strokeWidth={2} />
      </span>
    )
  }
  if (imageUrl) {
    return <img src={imageUrl} alt="" draggable={false} className={cn(base, 'object-contain')} />
  }
  const initials = projectShortName(project)
  return (
    <span
      aria-hidden
      className={cn(
        base,
        'leading-none font-semibold tracking-tight',
        Array.from(initials).length > 2 && THREE_LETTER_SIZES[size]
      )}
      style={tile}
    >
      {initials}
    </span>
  )
}
