import type { MovedPath } from '@/lib/ipc'

export const baseName = (path: string) => path.split(/[\\/]/).filter(Boolean).pop() ?? path

export const joinPath = (root: string, relative: string) => `${root.replace(/[\\/]$/, '')}/${relative}`

export const parentFolder = (path: string) => path.replace(/[\\/][^\\/]*$/, '')

export const isInside = (root: string, path: string) =>
  path === root || path.startsWith(`${root.replace(/[\\/]$/, '')}/`)

export const relativeTo = (root: string, path: string) =>
  path === root ? '' : path.slice(root.replace(/[\\/]$/, '').length + 1)

export const movedPath = (path: string, moves: ReadonlyArray<MovedPath>) => {
  for (const { from, to } of moves) if (isInside(from, path)) return `${to}${path.slice(from.length)}`
  return path
}

export const movedKeys = <T>(record: Record<string, T>, moves: ReadonlyArray<MovedPath>) =>
  Object.fromEntries(Object.entries(record).map(([path, value]) => [movedPath(path, moves), value]))

export const keysOutside = <T>(record: Record<string, T>, removed: ReadonlyArray<string>) =>
  Object.fromEntries(Object.entries(record).filter(([path]) => !removed.some((gone) => isInside(gone, path))))

// The part of a file name a rename selects: everything before the last dot, unless the name starts with it.
export const stemLength = (name: string, isDir: boolean) => {
  const dot = name.lastIndexOf('.')
  return isDir || dot <= 0 ? name.length : dot
}
