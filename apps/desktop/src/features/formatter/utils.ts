import { t } from '@lingui/core/macro'
import type { Options, Plugin } from 'prettier'
import { toast } from 'sonner'
import { useSettings, useSettingsDialog } from '@/features/settings/store'
import { useLayout } from '@/features/shell/store'
import { commandTabKey, openCommandTab } from '@/features/terminal/utils'
import { i18n } from '@/lib/i18n'
import { ipc } from '@/lib/ipc'
import type { CustomFormatter, FormatError, FormatterConfig, FormatterTool } from '@/lib/ipc'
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

export const formatSize = (bytes: number) => {
  const size = new Intl.NumberFormat(i18n.locale, { minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(
    bytes / 1_000_000
  )
  return t`${size} MB`
}

const formatterConfig = (): FormatterConfig => {
  const { customFormatters, disabledFormatters, useProjectFormatter } = useSettings.getState()
  return { custom: customFormatters, disabled: disabledFormatters, useProject: useProjectFormatter }
}

// A missing tool is toasted once per run, so format on save does not toast on every save.
const reportedMissing = new Set<FormatterTool>()

const reportFailure = (root: string, path: string, error: unknown) => {
  const file = fileName(path)
  if (!isFormatError(error)) {
    toast.error(t`Could not format ${file}`, { description: errorText(error) })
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
      toast.error(t`${name} is not installed`, {
        description: t`Install it to format ${file}.`,
        action: { label: t`Formatters`, onClick: () => useSettingsDialog.getState().open('formatters') }
      })
      return
    }
    case 'timedOut': {
      const { name, seconds } = error
      toast.error(t`${name} took too long`, {
        description: t`Formatting ${file} was stopped after ${seconds} s.`
      })
      return
    }
    case 'failed': {
      const { name } = error
      toast.error(t`${name} could not format ${file}`, { description: error.message })
      return
    }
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
    throw new Error(errorText(error).split('\n')[0], { cause: error })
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
    const { version } = status
    toast.success(version ? t`${name} ${version} is installed` : t`${name} is installed`)
    return status
  } catch (error) {
    setDownload(tool, { status: 'failed', message: errorText(error) })
    toast.error(t`Could not install ${name}`, { description: errorText(error) })
    return null
  }
}

export const uninstallFormatter = async (tool: FormatterTool) => {
  const { name } = FORMATTERS[tool]
  try {
    const status = await ipc.formatterUninstall(tool)
    useFormatter.getState().markChanged()
    toast(t`Removed Mood Code’s copy of ${name}`)
    return status
  } catch (error) {
    toast.error(t`Could not remove ${name}`, { description: errorText(error) })
    return null
  }
}

export const runInTerminal = (tool: FormatterTool, command: string) => {
  const { name } = FORMATTERS[tool]
  openCommandTab(t`Install ${name}`, null, commandTabKey(), `${command}\r`, () => {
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
