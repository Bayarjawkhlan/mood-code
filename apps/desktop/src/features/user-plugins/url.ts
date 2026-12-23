import { convertFileSrc } from '@tauri-apps/api/core'

const SCHEME = 'mood-plugin'

// macOS and Linux give every plugin a host of its own; Windows has one host for the scheme and the id leads the path.
export const pluginFileUrl = (pluginId: string, path: string) => {
  const file = path.split('/').map(encodeURIComponent).join('/')
  const base = convertFileSrc('', SCHEME)
  return base.startsWith('http') ? `${base}${pluginId}/${file}` : `${SCHEME}://${pluginId}/${file}`
}

export const isPluginUrl = (url: string) => url.startsWith(`${SCHEME}:`) || url.startsWith(`http://${SCHEME}.`)
