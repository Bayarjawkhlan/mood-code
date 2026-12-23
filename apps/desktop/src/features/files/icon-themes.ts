import { convertFileSrc } from '@tauri-apps/api/core'
import { useEffect, useSyncExternalStore } from 'react'
import { useSettings } from '@/features/settings/store'
import { customThemes, themeScheme } from '@/features/themes/utils'
import { parseItemId } from '@/features/user-plugins/contributions'
import { isPluginUrl, pluginFileUrl } from '@/features/user-plugins/url'
import { ipc } from '@/lib/ipc'
import type { IconThemeMap } from '@/lib/ipc'
import { EXTENSION_LANGUAGES } from './constants'

type Scheme = 'dark' | 'light'

// Theme maps load once per theme and scheme; `null` marks one that could not be read, so it is not asked again.
const maps = new Map<string, IconThemeMap | null>()
const listeners = new Set<() => void>()

const keyOf = (themeId: string, scheme: Scheme) => `${themeId}\n${scheme}`

const notify = () => {
  for (const listener of listeners) listener()
}

const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

// A plugin's icons go through its own address, not the asset protocol.
const withPluginUrls = (pluginId: string, map: IconThemeMap): IconThemeMap => ({
  ...map,
  icons: Object.fromEntries(Object.entries(map.icons).map(([id, path]) => [id, pluginFileUrl(pluginId, path)]))
})

const load = (themeId: string, scheme: Scheme) => {
  const key = keyOf(themeId, scheme)
  if (maps.has(key)) return
  maps.set(key, null)
  const item = parseItemId(themeId)
  const loading = item
    ? ipc.userPluginIconTheme(item.pluginId, item.id, scheme).then((map) => withPluginUrls(item.pluginId, map))
    : ipc.iconThemeLoad(themeId, scheme)
  loading
    .then((map) => {
      maps.set(key, map)
      notify()
    })
    .catch((error: unknown) => console.error('Could not load the icon theme', themeId, error))
}

// After an install, update or removal the theme's files changed, so its maps are read again.
export const forgetIconTheme = (themeId: string) => {
  for (const key of [...maps.keys()]) if (key.startsWith(`${themeId}\n`)) maps.delete(key)
  notify()
}

const useScheme = (): Scheme => {
  const isLight = useSettings((state) => themeScheme(state.theme, customThemes(state)) === 'light')
  return isLight ? 'light' : 'dark'
}

export const useIconThemeMap = (themeId: string | null) => {
  const scheme = useScheme()
  const key = themeId === null ? null : keyOf(themeId, scheme)
  const map = useSyncExternalStore(subscribe, () => (key === null ? null : (maps.get(key) ?? null)))

  useEffect(() => {
    if (themeId !== null) load(themeId, scheme)
  }, [themeId, scheme])

  return map
}

const languageOf = (lower: string) => {
  for (let dot = lower.indexOf('.'); dot !== -1; dot = lower.indexOf('.', dot + 1)) {
    const language = EXTENSION_LANGUAGES[lower.slice(dot + 1)]
    if (language) return language
  }
  return EXTENSION_LANGUAGES[lower] ?? null
}

// VS Code's order: file name, then the longest matching extension, then the language. `null` means the theme has no
// icon of its own for this name and would show its default.
const themeIconId = (map: IconThemeMap, name: string, isDir: boolean, isOpen: boolean): string | null => {
  const lower = name.toLowerCase()
  if (isDir) return (isOpen ? map.folderNamesExpanded[lower] : map.folderNames[lower]) ?? null
  const byName = map.fileNames[lower]
  if (byName) return byName
  for (let dot = lower.indexOf('.'); dot !== -1; dot = lower.indexOf('.', dot + 1)) {
    const byExtension = map.fileExtensions[lower.slice(dot + 1)]
    if (byExtension) return byExtension
  }
  const language = languageOf(lower)
  return language === null ? null : (map.languageIds[language] ?? null)
}

const themeDefaultId = (map: IconThemeMap, isDir: boolean, isOpen: boolean) =>
  isDir ? (isOpen ? (map.folderExpanded ?? map.folder) : map.folder) : map.file

const urlOf = (map: IconThemeMap, id: string | null) => {
  const path = id === null ? undefined : map.icons[id]
  if (path === undefined) return null
  return isPluginUrl(path) ? path : convertFileSrc(path)
}

// `materialHasIcon` lets a name the theme lacks fall back to Material's own icon before the theme's default.
export const useThemeIconUrl = (
  themeId: string | null,
  name: string,
  isDir: boolean,
  isOpen: boolean,
  materialHasIcon = false
) => {
  const map = useIconThemeMap(themeId)
  if (!map) return null
  const specific = urlOf(map, themeIconId(map, name, isDir, isOpen))
  if (specific) return specific
  if (materialHasIcon) return null
  return urlOf(map, themeDefaultId(map, isDir, isOpen))
}
