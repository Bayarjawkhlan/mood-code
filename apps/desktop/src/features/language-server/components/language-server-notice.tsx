import { Trans, useLingui } from '@lingui/react/macro'
import { Button } from '@/components/ui/button'
import { TriangleAlertIcon, XIcon } from 'lucide-react'
import { useLanguageServers } from '../store'
import { parseConnectionKey, restartServer, serverKeysFor, serverName } from '../utils'

export const LanguageServerNotice = ({ path }: { path: string }) => {
  const { t } = useLingui()
  const servers = useLanguageServers((state) => state.servers)
  const dismissed = useLanguageServers((state) => state.dismissed)
  const dismissNotice = useLanguageServers((state) => state.dismissNotice)

  const key = serverKeysFor(path).find((item) => {
    const kind = servers[item]?.kind
    return !dismissed.includes(item) && (kind === 'noNode' || kind === 'noPackages' || kind === 'failed')
  })
  const server = key ? servers[key] : undefined
  if (!key || !server || server.kind === 'starting' || server.kind === 'running') return null
  const message = server.kind === 'failed' ? server.message : null
  const name = serverName(parseConnectionKey(key).server)

  return (
    <div
      role='status'
      className='flex shrink-0 items-center gap-2 border-b bg-sidebar px-3 py-1.5 text-xs text-muted-foreground'
    >
      <TriangleAlertIcon className='size-3.5 shrink-0 text-(--code-warning)' />
      <p className='min-w-0 flex-1 truncate' title={message ?? undefined}>
        {server.kind === 'noPackages' ? (
          <Trans>
            Hover, errors and Go to Definition are off: this worktree has no node_modules. Install the project’s
            packages in it, then restart the server.
          </Trans>
        ) : message === null ? (
          <Trans>
            Hover, errors and Go to Definition are off: {name} needs Node.js, which was not found. Install Node.js, then
            restart the server.
          </Trans>
        ) : (
          <Trans>
            {name} stopped: {message}
          </Trans>
        )}
      </p>
      <Button size='xs' variant='ghost' onClick={() => restartServer(key)}>
        <Trans>Restart server</Trans>
      </Button>
      <button type='button' aria-label={t`Dismiss`} className='icon-action' onClick={() => dismissNotice(key)}>
        <XIcon />
      </button>
    </div>
  )
}
