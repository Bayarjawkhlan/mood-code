import type { ScmProvider } from '@/lib/ipc'

export type ScmRow = ScmProvider | 'bitbucket'

// What an install waits for: a provider's CLI, or git itself.
export type InstallTarget = ScmProvider | 'git'

export type MarkTone = 'ready' | 'attention' | 'off'
