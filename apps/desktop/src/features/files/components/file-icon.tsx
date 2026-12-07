import { cn } from '@/lib/utils'

import { fileIconName, folderIconName, useIconUrl } from '../utils'

type FileIconProps = { name: string; isDir?: boolean; isOpen?: boolean; className?: string }

export const FileIcon = ({ name, isDir = false, isOpen = false, className }: FileIconProps) => {
  const url = useIconUrl(isDir ? folderIconName(name, isOpen) : fileIconName(name))

  if (!url) return <span aria-hidden className={cn('size-4 shrink-0', className)} />
  return <img src={url} alt="" draggable={false} className={cn('size-4 shrink-0', className)} />
}
