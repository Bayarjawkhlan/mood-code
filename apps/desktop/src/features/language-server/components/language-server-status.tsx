import { Trans, useLingui } from '@lingui/react/macro'
import { Button } from '@/components/ui/button'
import { baseName } from '@/features/files/paths'
import { SettingsRowFrame } from '@/features/settings/components/settings-card'
import { useWorkspace } from '@/features/workspace/store'
import { RotateCcwIcon } from 'lucide-react'
import { useLanguageServers } from '../store'
import type { ServerState } from '../types'
import { parseConnectionKey, restartServer, serverName } from '../utils'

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
      const { typescript, name, version, path } = server.info
      if (!typescript) {
        return (
          <span className='font-mono break-all'>
            {name} {version} · {path}
          </span>
        )
      }
      const typescriptVersion = typescript.version
      const { nodePath } = typescript
      return (
        <span className='flex flex-col gap-0.5'>
          <span>
            {typescript.source === 'project' ? (
              <Trans>TypeScript {typescriptVersion}, from the project’s node_modules</Trans>
            ) : (
              <Trans>TypeScript {typescriptVersion}, Mood Code’s copy (the project has no TypeScript 6 or older)</Trans>
            )}
          </span>
          <span className='font-mono break-all'>
            {name} {version} · {nodePath}
          </span>
        </span>
      )
    }
    case 'noNode':
      return (
        <Trans>Node.js was not found on the PATH or in Homebrew, nvm, fnm or Volta. Install it, then restart.</Trans>
      )
    case 'noPackages':
      return <Trans>This worktree has no node_modules. Install the project’s packages in it, then restart.</Trans>
    case 'failed':
      return <span className='break-words'>{server.message}</span>
  }
}

export const LanguageServerStatus = () => {
  const { t } = useLingui()
  const servers = useLanguageServers((state) => state.servers)
  const projects = useWorkspace((state) => state.projects)

  const keys = Object.keys(servers).sort()
  if (keys.length === 0) {
    return (
      <SettingsRowFrame
        id='language-server-status'
        title={t`Language servers`}
        description={t`None running. One starts when you open a file of a language whose plugin is installed.`}
      >
        {null}
      </SettingsRowFrame>
    )
  }
  return keys.map((key) => {
    const server = servers[key]
    if (!server) return null
    const { root } = parseConnectionKey(key)
    const name = projects.find((project) => project.path === root)?.name ?? baseName(root)
    const title = serverName(parseConnectionKey(key).server)
    return (
      <SettingsRowFrame
        key={key}
        id={`language-server-${key}`}
        title={t`${title}: ${name}`}
        description={<ServerDescription server={server} />}
      >
        <Button
          id={`language-server-${key}`}
          size='sm'
          variant='secondary'
          disabled={server.kind === 'starting'}
          onClick={() => restartServer(key)}
        >
          <RotateCcwIcon />
          <Trans>Restart server</Trans>
        </Button>
      </SettingsRowFrame>
    )
  })
}
