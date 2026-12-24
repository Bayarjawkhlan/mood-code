import { t } from '@lingui/core/macro'
import type { Options, Plugin } from 'prettier'
import { toast } from 'sonner'
import { leftOutFormatterPlugins } from '@/features/plugins/filter'
import { usePlugins } from '@/features/plugins/store'
import { useSettings } from '@/features/settings/store'
import { mainFolderOf } from '@/features/workspace/project-root'
import { ipc } from '@/lib/ipc'
import type { CustomFormatter, FormatError, FormatterConfig, FormatterTool } from '@/lib/ipc'
import { FORMATTER_CATALOG, FORMATTER_TOOLS } from './constants'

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

const formatterConfig = (root: string): FormatterConfig => {
  const { customFormatters, disabledFormatters, useProjectFormatter } = useSettings.getState()
  const leftOut = leftOutFormatterPlugins(usePlugins.getState().installed)
  return {
    custom: customFormatters,
    disabled: disabledFormatters,
    useProject: useProjectFormatter,
    leftOut,
    mainFolder: mainFolderOf(root)
  }
}

// A missing tool is toasted once per run, so format on save does not toast on every save.
const reportedMissing = new Set<FormatterTool>()

const reportNoFormatter = (path: string) => {
  const file = fileName(path)
  toast.info(t`${file} was not formatted`, {
    description: t`No formatter is installed and switched on for this kind of file.`
  })
}

const reportFailure = (path: string, error: unknown, isAsked: boolean) => {
  const file = fileName(path)
  if (!isFormatError(error)) {
    toast.error(t`Could not format ${file}`, { description: errorText(error) })
    return
  }
  switch (error.type) {
    case 'unsupported':
      if (isAsked) reportNoFormatter(path)
      return
    case 'missing': {
      if (!isAsked && reportedMissing.has(error.tool)) return
      reportedMissing.add(error.tool)
      const { name } = FORMATTER_CATALOG[error.tool]
      const { plugin } = error
      toast.error(t`${name} is not installed`, {
        description: t`Install it to format ${file}.`,
        action: { label: t`Install…`, onClick: () => usePlugins.getState().openPicker(plugin) }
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

const reportedProjects = new Set<string>()

const reportNotInstalled = (root: string, path: string, name: string, isAsked: boolean) => {
  const key = `${name}\n${root}`
  if (!isAsked && reportedProjects.has(key)) return
  reportedProjects.add(key)
  const file = fileName(path)
  toast.warning(t`${file} was not formatted`, {
    description: t`This project is written for ${name}, which is not in its node_modules. Install the project’s packages to format on save.`
  })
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

// `projectRoot` is null for a file outside every project. Nobody chose a style there, so a save only runs a formatter the
// user wrote for its type.
export const formatDocument = async (
  projectRoot: string | null,
  path: string,
  text: string,
  isAsked = false
): Promise<string | null> => {
  const root = projectRoot ?? ''
  const config = formatterConfig(root)
  try {
    const route = await ipc.formatResolve(root, path, config)
    if (projectRoot === null && !isAsked && route.source !== 'custom') return null
    switch (route.source) {
      case 'none':
        if (isAsked) reportNoFormatter(path)
        return null
      case 'notInstalled':
        reportNotInstalled(root, path, route.name, isAsked)
        return null
      case 'builtin': {
        if (route.tool !== 'prettier') return await ipc.formatText(root, path, text, config)
        const formatted = await formatWithBundledPrettier(root, path, text)
        if (formatted === null && isAsked) reportNoFormatter(path)
        return formatted
      }
      case 'project':
      case 'custom':
      case 'plugin':
        return await ipc.formatText(root, path, text, config)
    }
  } catch (error) {
    reportFailure(path, error, isAsked)
    return null
  }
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

export const parseFormatterTools = (raw: unknown): Array<FormatterTool> =>
  Array.isArray(raw) ? FORMATTER_TOOLS.filter((tool) => raw.includes(tool)) : []

const parseCustomFormatter = (raw: unknown): CustomFormatter | null => {
  if (typeof raw !== 'object' || raw === null) return null
  const { id, name, fileTypes, command, enabled } = raw as Record<string, unknown>
  if (typeof id !== 'string' || typeof name !== 'string' || typeof command !== 'string') return null
  const types = Array.isArray(fileTypes) ? fileTypes.filter((type): type is string => typeof type === 'string') : []
  return { id, name, fileTypes: types, command, enabled: enabled !== false }
}

export const parseCustomFormatters = (raw: unknown): Array<CustomFormatter> =>
  Array.isArray(raw)
    ? raw.map(parseCustomFormatter).filter((formatter): formatter is CustomFormatter => formatter !== null)
    : []

// Installing a plugin's formatter makes the next save try it again, and toast again if it is still missing.
export const forgetMissingFormatters = () => reportedMissing.clear()
