import type { Options, Plugin } from 'prettier'
import { toast } from 'sonner'

import { type FormatError, type FormatterKind, type FormatterTool, ipc, type MissingFormatter } from '@/lib/ipc'

import { FORMATTER_NAMES, INSTALL_LOG_LINES } from './constants'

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
  typeof error === 'object' && error !== null && 'type' in error && 'kind' in error

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error))

const fileName = (path: string) => path.split(/[\\/]/).pop() ?? path

// A missing tool is reported once per run, so format on save does not toast on every save.
const reportedMissing = new Set<FormatterKind>()

const reportFailure = (path: string, error: unknown) => {
  if (!isFormatError(error)) {
    toast.error(`Could not format ${fileName(path)}`, { description: errorText(error) })
    return
  }
  const name = FORMATTER_NAMES[error.kind]
  switch (error.type) {
    case 'unsupported':
      return
    case 'missing':
      if (reportedMissing.has(error.kind)) return
      reportedMissing.add(error.kind)
      toast.error(`${name} is not installed`, { description: `Install ${name} to format ${fileName(path)}.` })
      return
    case 'timedOut':
      toast.error(`${name} took too long`, { description: `Formatting ${fileName(path)} was stopped after 10 s.` })
      return
    case 'failed':
      toast.error(`${name} could not format ${fileName(path)}`, { description: error.message })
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
  try {
    const { kind } = await ipc.formatResolve(root, path)
    switch (kind) {
      case 'none':
        return null
      case 'bundledPrettier':
        return await formatWithBundledPrettier(root, path, text)
      case 'projectPrettier':
      case 'projectBiome':
      case 'rustfmt':
      case 'gofmt':
      case 'ruff':
        return await ipc.formatText(root, path, text)
    }
  } catch (error) {
    reportFailure(path, error)
    return null
  }
}

export const installFormatter = async (tool: FormatterTool, onLines: (lines: Array<string>) => void) => {
  let lines: Array<string> = []
  await ipc.formatterInstall(tool, ({ line }) => {
    lines = [...lines, line].slice(-INSTALL_LOG_LINES)
    onLines(lines)
  })
}

// Checked once per project per app run and kept here, so the alert survives the sidebar closing.
const missingByProject = new Map<string, Promise<Array<MissingFormatter>>>()

export const missingFormatters = (projectId: string, root: string) => {
  let missing = missingByProject.get(projectId)
  if (!missing) {
    missing = ipc.formattersMissing(root).catch((error: unknown) => {
      console.error('Could not check for missing formatters', error)
      return []
    })
    missingByProject.set(projectId, missing)
  }
  return missing
}

export const rememberMissing = (projectId: string, missing: Array<MissingFormatter>) =>
  missingByProject.set(projectId, Promise.resolve(missing))
