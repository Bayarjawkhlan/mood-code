import { Trans, useLingui } from '@lingui/react/macro'
import { Button } from '@/components/ui/button'
import { TriangleAlertIcon, XIcon } from 'lucide-react'
import { useLanguageServers } from '../store'
import { restartServer, rootFor } from '../utils'

export const LanguageServerNotice = ({ path }: { path: string }) => {
  const { t } = useLingui()
  const root = rootFor(path)
  const server = useLanguageServers((state) => (root ? state.servers[root] : undefined))
  const isDismissed = useLanguageServers((state) => (root ? state.dismissed.includes(root) : true))
  const dismissNotice = useLanguageServers((state) => state.dismissNotice)

  if (!root || isDismissed || (server?.kind !== 'noNode' && server?.kind !== 'failed')) return null
  const message = server.kind === 'failed' ? server.message : null

  return (
    <div
      role='status'
      className='flex shrink-0 items-center gap-2 border-b bg-sidebar px-3 py-1.5 text-xs text-muted-foreground'
    >
      <TriangleAlertIcon className='size-3.5 shrink-0 text-(--code-warning)' />
      <p className='min-w-0 flex-1 truncate' title={message ?? undefined}>
        {message === null ? (
          <Trans>
            Hover, errors and Go to Definition are off: Node.js was not found. Install Node.js, then restart the
            TypeScript server.
          </Trans>
        ) : (
          <Trans>The TypeScript server stopped: {message}</Trans>
        )}
      </p>
      <Button size='xs' variant='ghost' onClick={() => restartServer(root)}>
        <Trans>Restart server</Trans>
      </Button>
      <button type='button' aria-label={t`Dismiss`} className='icon-action' onClick={() => dismissNotice(root)}>
        <XIcon />
      </button>
    </div>
  )
}
