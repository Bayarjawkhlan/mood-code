import type { Options, Plugin } from 'prettier'
import { toast } from 'sonner'

import { useSettings, useSettingsDialog } from '@/features/settings/store'
import { useLayout } from '@/features/shell/store'
import { useTerminals } from '@/features/terminal/store'
import { openCommandTab } from '@/features/terminal/utils'
import { type CustomFormatter, type FormatError, type FormatterConfig, type FormatterTool, ipc } from '@/lib/ipc'

import { FORMATTERS } from './constants'
import { useFormatter } from './store'

type BundledPrettier = { format: (source: string, options: Options) => Promise<string>; plugins: Array<Plugin> }

let bundledPrettier: Promise<BundledPrettier> | null = null

// Loaded on first use so Prettier and its parsers stay out of the main chunk.
const loadBundledPrettier = () => {
  bundledPrettier ??= Promise.all([
    import('prettier/standalone'),
    import('prettier/plugins/babel'),
    import('prettier/plugins/estree'),
    import('prettier/plugins/typescript'),
    import('prettier/plugins/postcss'),
    import('prettier/plugins/html'),
    import('prettier/plugins/markdown'),
    import('prettier/plugins/yaml')
  ]).then(([prettier, ...plugins]) => ({ format: prettier.format, plugins: plugins as Array<Plugin> }))
  bundledPrettier.catch(() => {
    bundledPrettier = null
  })
  return bundledPrettier
}

const isFormatError = (error: unknown): error is FormatError =>
  typeof error === 'object' && error !== null && 'type' in error

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error))

const fileName = (path: string) => path.split(/[\\/]/).pop() ?? path

export const formatSize = (bytes: number) => `${(bytes / 1_000_000).toFixed(1)} MB`

const formatterConfig = (): FormatterConfig => {
  const { customFormatters, disabledFormatters, useProjectFormatter } = useSettings.getState()
  return { custom: customFormatters, disabled: disabledFormatters, useProject: useProjectFormatter }
}

// A missing tool is toasted once per run, so format on save does not toast on every save.
const reportedMissing = new Set<FormatterTool>()

const reportFailure = (root: string, path: string, error: unknown) => {
  if (!isFormatError(error)) {
    toast.error(`Could not format ${fileName(path)}`, { description: errorText(error) })
    return
  }
  switch (error.type) {
    case 'unsupported':
      return
    case 'missing': {
      useFormatter.getState().reportMissing(root, { tool: error.tool, download: error.download })
      if (reportedMissing.has(error.tool)) return
      reportedMissing.add(error.tool)
      const { name } = FORMATTERS[error.tool]
      toast.error(`${name} is not installed`, {
        description: `Install it to format ${fileName(path)}.`,
        action: { label: 'Formatters', onClick: () => useSettingsDialog.getState().open('formatters') }
      })
      return
    }
    case 'timedOut':
      toast.error(`${error.name} took too long`, {
        description: `Formatting ${fileName(path)} was stopped after ${error.seconds} s.`
      })
      return
    case 'failed':
      toast.error(`${error.name} could not format ${fileName(path)}`, { description: error.message })
      return
  }
}

const formatWithBundledPrettier = async (root: string, path: string, text: string) => {
  const [prettier, config] = await Promise.all([loadBundledPrettier(), ipc.prettierConfig(root, path)])
  try {
    return await prettier.format(text, { ...config, filepath: path, plugins: prettier.plugins })
  } catch (error) {
    // A file type none of the bundled parsers knows has no formatter, which is not a failure.
    if (error instanceof Error && error.name === 'UndefinedParserError') return null
    // Prettier appends a code frame after the first line; the toast keeps the message.
    throw new Error(errorText(error).split('\n')[0])
  }
}

export const formatDocument = async (root: string, path: string, text: string): Promise<string | null> => {
  const config = formatterConfig()
  try {
    const route = await ipc.formatResolve(root, path, config)
    switch (route.source) {
      case 'none':
        return null
      case 'builtin':
        if (route.tool === 'prettier') return await formatWithBundledPrettier(root, path, text)
        return await ipc.formatText(root, path, text, config)
      case 'project':
      case 'custom':
        return await ipc.formatText(root, path, text, config)
    }
  } catch (error) {
    reportFailure(root, path, error)
    return null
  }
}

export const downloadFormatter = async (tool: FormatterTool) => {
  const { setDownload, clearMissing, markChanged } = useFormatter.getState()
  const { name } = FORMATTERS[tool]
  setDownload(tool, { status: 'downloading', progress: null })
  try {
    const status = await ipc.formatterDownload(tool, (progress) =>
      setDownload(tool, { status: 'downloading', progress })
    )
    setDownload(tool, null)
    clearMissing(tool)
    reportedMissing.delete(tool)
    markChanged()
    toast.success(status.version ? `${name} ${status.version} is installed` : `${name} is installed`)
    return status
  } catch (error) {
    setDownload(tool, { status: 'failed', message: errorText(error) })
    toast.error(`Could not install ${name}`, { description: errorText(error) })
    return null
  }
}

export const uninstallFormatter = async (tool: FormatterTool) => {
  const { name } = FORMATTERS[tool]
  try {
    const status = await ipc.formatterUninstall(tool)
    useFormatter.getState().markChanged()
    toast(`Removed Mood Code’s copy of ${name}`)
    return status
  } catch (error) {
    toast.error(`Could not remove ${name}`, { description: errorText(error) })
    return null
  }
}

export const runInTerminal = (tool: FormatterTool, command: string) => {
  openCommandTab(`Install ${FORMATTERS[tool].name}`, null, useTerminals.getState().shownKey, `${command}\r`, () => {
    useFormatter.getState().markChanged()
  })
  useLayout.getState().setTerminalOpen(true)
  useSettingsDialog.getState().close()
}

export const parseFileTypes = (text: string) => {
  const types = text
    .split(/[\s,]+/)
    .map((type) => type.trim().replace(/^\*(?=\.)/, ''))
    .filter((type) => type.length > 0 && type !== '.')
  return [...new Set(types)]
}

// A picked program goes into a shell command line, so a path with spaces or quotes is single-quoted.
export const programCommand = (path: string) =>
  /^[\w@%+=:,./-]+$/.test(path) ? path : `'${path.replace(/'/g, `'\\''`)}'`

export const updateCustomFormatters = (update: (list: Array<CustomFormatter>) => Array<CustomFormatter>) => {
  const { customFormatters, update: save } = useSettings.getState()
  save({ customFormatters: update(customFormatters) })
}

export const moveCustomFormatter = (id: string, beforeId: string | null) =>
  updateCustomFormatters((list) => {
    const moving = list.find((item) => item.id === id)
    if (!moving) return list
    const rest = list.filter((item) => item.id !== id)
    const index = beforeId === null ? rest.length : rest.findIndex((item) => item.id === beforeId)
    return [...rest.slice(0, index < 0 ? rest.length : index), moving, ...rest.slice(index < 0 ? rest.length : index)]
  })

export const setFormatterEnabled = (tool: FormatterTool, enabled: boolean) => {
  const { disabledFormatters, update } = useSettings.getState()
  const rest = disabledFormatters.filter((item) => item !== tool)
  update({ disabledFormatters: enabled ? rest : [...rest, tool] })
}
