import { useIconThemeMap, useThemeIconUrl } from '@/features/files/icon-themes'
import { useIconUrl } from '@/features/files/utils'
import type { PluginInfo } from '@/lib/ipc'
import { cn } from '@/lib/utils'
import { PaletteIcon } from 'lucide-react'
import { LOGOS } from '../constants'

const PREVIEW_FILES = ['index.ts', 'main.py', 'package.json', 'README.md', 'Dockerfile']

const ThemeIcon = ({ themeId, name }: { themeId: string; name: string }) => {
  const url = useThemeIconUrl(themeId, name, false, false)

  if (!url) return <span className='size-4' />
  return <img src={url} alt='' draggable={false} className='size-4' />
}

const IconThemeStrip = ({ themeId, isInstalled }: { themeId: string; isInstalled: boolean }) => {
  const map = useIconThemeMap(isInstalled ? themeId : null)

  if (!map) {
    return (
      <span className='flex size-9 items-center justify-center rounded-sm border border-line bg-panel text-muted-foreground'>
        <PaletteIcon className='size-4' />
      </span>
    )
  }
  return (
    <span className='flex h-9 items-center gap-1 rounded-sm border border-line bg-panel px-1.5'>
      {PREVIEW_FILES.map((name) => (
        <ThemeIcon key={name} themeId={themeId} name={name} />
      ))}
    </span>
  )
}

type PluginLogoProps = { plugin: PluginInfo; isInstalled: boolean; className?: string }

export const PluginLogo = ({ plugin, isInstalled, className }: PluginLogoProps) => {
  const url = useIconUrl(LOGOS[plugin.id] ?? 'file')

  if (plugin.category === 'iconTheme') return <IconThemeStrip themeId={plugin.id} isInstalled={isInstalled} />
  return (
    <span
      className={cn(
        'flex size-9 shrink-0 items-center justify-center rounded-sm border border-line bg-panel',
        className
      )}
    >
      {url ? <img src={url} alt='' draggable={false} className='size-5' /> : null}
    </span>
  )
}
