import { cn } from '@/lib/utils'
import { PuzzleIcon } from 'lucide-react'
import { TOOL_ICONS } from '../icons'
import { pluginFileUrl } from '../url'

type ToolIconProps = { pluginId: string; icon: string | null; revision: string; className?: string }

// A file icon is drawn as an image, where a script inside an SVG never runs.
export const ToolIcon = ({ pluginId, icon, revision, className }: ToolIconProps) => {
  const Icon = icon === null ? PuzzleIcon : TOOL_ICONS[icon]
  if (Icon) return <Icon className={className} />
  return (
    <img
      src={`${pluginFileUrl(pluginId, icon ?? '')}?${encodeURIComponent(revision)}`}
      alt=''
      draggable={false}
      className={cn('object-contain', className)}
    />
  )
}
