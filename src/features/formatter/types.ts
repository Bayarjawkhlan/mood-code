import type { FormatterDownload, FormatterDownloadProgress, FormatterTool } from '@/lib/ipc'

export type FormatterSnapshot = {
  declined: Record<string, Array<FormatterTool>>
}

export type DownloadState =
  | { status: 'downloading'; progress: FormatterDownloadProgress | null }
  | { status: 'failed'; message: string }

export type MissingTool = { tool: FormatterTool; download: FormatterDownload | null }
