import { MATERIAL_ICON_THEME } from '@/features/plugins/constants'
import { useSettings } from '@/features/settings/store'
import { cn } from '@/lib/utils'
import { useThemeIconUrl } from '../icon-themes'
import { defaultFileIcon, fileIconName, folderIconName, useIconUrl } from '../utils'

type FileIconProps = { name: string; isDir?: boolean; isOpen?: boolean; className?: string }

export const FileIcon = ({ name, isDir = false, isOpen = false, className }: FileIconProps) => {
  const iconTheme = useSettings((state) => state.iconTheme)

  const material = isDir ? folderIconName(name, isOpen) : fileIconName(name)
  const materialDefault = isDir ? folderIconName('', isOpen) : defaultFileIcon
  const themeId = iconTheme === MATERIAL_ICON_THEME ? null : iconTheme
  const themed = useThemeIconUrl(themeId, name, isDir, isOpen, material !== materialDefault)
  const fallback = useIconUrl(material)

  const url = themed ?? fallback
  if (!url) return <span aria-hidden className={cn('size-4 shrink-0', className)} />
  return <img src={url} alt='' draggable={false} className={cn('size-4 shrink-0', className)} />
}
