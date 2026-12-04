import type { FormatterTool } from '@/lib/ipc'

export type FormatterSnapshot = {
  // Project id to the tools whose install prompt the user answered with "Not now".
  declined: Record<string, Array<FormatterTool>>
}

export type InstallState =
  | { status: 'idle' }
  | { status: 'running'; lines: Array<string> }
  | { status: 'done'; lines: Array<string> }
  | { status: 'failed'; lines: Array<string>; message: string }
