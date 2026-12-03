import { getIcon } from 'material-file-icons'

const iconCache = new Map<string, string>()

export const fileIconSvg = (name: string) => {
  const cached = iconCache.get(name)
  if (cached) return cached
  const svg = getIcon(name).svg
  iconCache.set(name, svg)
  return svg
}

export const baseName = (path: string) => path.split(/[\\/]/).filter(Boolean).pop() ?? path

export const joinPath = (root: string, relative: string) => `${root.replace(/[\\/]$/, '')}/${relative}`
