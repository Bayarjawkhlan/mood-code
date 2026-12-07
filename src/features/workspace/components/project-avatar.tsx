import { cn } from '@/lib/utils'

import { PROJECT_ICONS } from '../constants'
import type { Project } from '../types'
import { avatarHue, projectInitials, useProjectImageUrl } from '../utils'

const SIZES = {
  xs: 'size-3.5 rounded-[3px] text-[7px]',
  sm: 'size-4 rounded text-[8px]',
  md: 'size-5 rounded-[5px] text-[9px]',
  lg: 'size-7 rounded-md text-[11px]'
} as const

type ProjectAvatarProps = { project: Project | null; size?: keyof typeof SIZES; className?: string }

export const ProjectAvatar = ({ project, size = 'sm', className }: ProjectAvatarProps) => {
  const imageUrl = useProjectImageUrl(project)

  const base = cn(
    'inline-flex shrink-0 items-center justify-center overflow-hidden select-none',
    SIZES[size],
    className
  )

  if (!project) {
    return <span aria-hidden className={cn(base, 'border border-dashed border-muted-foreground/50')} />
  }
  const hue = avatarHue(project.name)
  const tint = {
    color: `light-dark(color-mix(in oklab, ${hue} 55%, black), ${hue})`,
    backgroundColor: `color-mix(in oklab, ${hue} 20%, transparent)`
  }
  const chosen = PROJECT_ICONS.find((option) => option.id === project.icon)
  if (chosen) {
    const Icon = chosen.icon
    return (
      <span aria-hidden className={base} style={tint}>
        <Icon className="size-[70%]" strokeWidth={2} />
      </span>
    )
  }
  if (imageUrl) {
    return <img src={imageUrl} alt="" draggable={false} className={cn(base, 'object-contain')} />
  }
  const initials = projectInitials(project.name)
  return (
    <span
      aria-hidden
      className={cn(base, 'leading-none font-semibold')}
      style={tint}
    >
      {initials}
    </span>
  )
}
