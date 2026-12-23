import type { AgentKind, ProviderInstanceStatus } from '@/lib/ipc'

export type Coverage = 'yes' | 'checking' | 'sharedServer' | 'notSignedIn' | 'notInstalled'

export const toolCoverage = (kind: AgentKind, status: Pick<ProviderInstanceStatus, 'state'> | undefined): Coverage => {
  // Mirrors ToolServer::args in src-tauri/src/memory/mod.rs, which never gives OpenCode a thread's link.
  if (kind === 'opencode') return 'sharedServer'
  if (!status) return 'checking'
  switch (status.state) {
    case 'authenticated':
      return 'yes'
    case 'notInstalled':
      return 'notInstalled'
    case 'notSignedIn':
    case 'disabled':
      return 'notSignedIn'
  }
}
