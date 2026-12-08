import { Trans, useLingui } from '@lingui/react/macro'
import { Button } from '@/components/ui/button'
import { baseName } from '@/features/files/paths'
import { SettingsRowFrame } from '@/features/settings/components/settings-card'
import { useWorkspace } from '@/features/workspace/store'
import { RotateCcwIcon } from 'lucide-react'
import { useLanguageServers } from '../store'
import type { ServerState } from '../types'
import { restartServer } from '../utils'

const ServerDescription = ({ server }: { server: ServerState }) => {
  switch (server.kind) {
    case 'starting': {
      if (!server.download) return <Trans>Starting…</Trans>
      const { name } = server.download
      const percent = Math.round((server.download.downloaded / Math.max(server.download.total, 1)) * 100)
      return (
        <Trans>
          Downloading {name}… {percent}%
        </Trans>
      )
    }
    case 'running': {
      const { typescriptVersion, serverVersion, nodePath } = server.info
      return (
        <span className='flex flex-col gap-0.5'>
          <span>
            {server.info.source === 'project' ? (
              <Trans>TypeScript {typescriptVersion}, from the project’s node_modules</Trans>
            ) : (
              <Trans>TypeScript {typescriptVersion}, Mood Code’s copy (the project has no TypeScript 6 or older)</Trans>
            )}
          </span>
          <span className='font-mono break-all'>
            typescript-language-server {serverVersion} · {nodePath}
          </span>
        </span>
      )
    }
    case 'noNode':
      return (
        <Trans>Node.js was not found on the PATH or in Homebrew, nvm, fnm or Volta. Install it, then restart.</Trans>
      )
    case 'failed':
      return <span className='break-words'>{server.message}</span>
  }
}

export const LanguageServerStatus = () => {
  const { t } = useLingui()
  const servers = useLanguageServers((state) => state.servers)
  const projects = useWorkspace((state) => state.projects)

  const roots = Object.keys(servers).sort()
  if (roots.length === 0) {
    return (
      <SettingsRowFrame
        id='language-server-status'
        title={t`TypeScript server`}
        description={t`Not running. It starts when you open a TypeScript or JavaScript file in a project.`}
      >
        {null}
      </SettingsRowFrame>
    )
  }
  return roots.map((root) => {
    const server = servers[root]
    if (!server) return null
    const name = projects.find((project) => project.path === root)?.name ?? baseName(root)
    return (
      <SettingsRowFrame
        key={root}
        id={`language-server-${root}`}
        title={t`TypeScript server: ${name}`}
        description={<ServerDescription server={server} />}
      >
        <Button
          id={`language-server-${root}`}
          size='sm'
          variant='secondary'
          disabled={server.kind === 'starting'}
          onClick={() => restartServer(root)}
        >
          <RotateCcwIcon />
          <Trans>Restart server</Trans>
        </Button>
      </SettingsRowFrame>
    )
  })
}
