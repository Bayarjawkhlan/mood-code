import { Trans, useLingui } from '@lingui/react/macro'
import { Fragment, useState } from 'react'
import { Button } from '@/components/ui/button'
import { shortPath } from '@/features/skills/filter'
import type { McpRow, McpServer } from '@/lib/ipc'
import { cn } from '@/lib/utils'
import { PlusIcon } from 'lucide-react'
import { agentsMissing, visibleServers } from '../filter'
import { targetOf } from '../server-form'
import { useHub } from '../store'
import { openHubFile, reviewServer } from '../utils'
import { AddServerDialog } from './add-server-dialog'
import { AgentTag, AgentTags } from './agent-tag'

const STATE_CLASS: Record<McpRow['state'], string> = { ok: 'border-fg2', signIn: 'border-warn', error: 'border-bad' }

const StateDot = ({ state }: { state: McpRow['state'] }) => (
  <span aria-hidden className={cn('size-2.5 shrink-0 rounded-full border-[1.5px]', STATE_CLASS[state])} />
)

const StateText = ({ state }: { state: McpRow['state'] }) => {
  switch (state) {
    case 'ok':
      return <Trans>ok</Trans>
    case 'signIn':
      return (
        <span className='text-warn'>
          <Trans>sign in</Trans>
        </span>
      )
    case 'error':
      return (
        <span className='text-bad'>
          <Trans>error</Trans>
        </span>
      )
  }
}

const Secrets = ({ values }: { values: Record<string, string> }) => {
  const { t } = useLingui()
  const [isShown, setIsShown] = useState(false)

  const entries = Object.entries(values)
  if (entries.length === 0) return null
  return (
    <div className='flex flex-col gap-0.5 font-mono text-[11.5px]'>
      {entries.map(([key, value]) => (
        <span key={key} className='truncate'>
          {key}={isShown ? value : '••••••'}
        </span>
      ))}
      <button
        type='button'
        onClick={() => setIsShown(!isShown)}
        aria-label={isShown ? t`Hide values` : t`Show values`}
        className='w-fit text-[11.5px] text-muted-foreground underline-offset-2 hover:text-foreground hover:underline'
      >
        {isShown ? <Trans>Hide</Trans> : <Trans>Show</Trans>}
      </button>
    </div>
  )
}

const ServerDetail = ({ row }: { row: McpRow }) => {
  const home = useHub((state) => state.agents?.home ?? '')
  return (
    <ul className='flex flex-col gap-2 bg-panel px-4 py-3'>
      {row.entries.map((entry) => (
        <li key={entry.file} className='flex items-start gap-3 text-[12px]'>
          {entry.agent ? (
            <AgentTag id={entry.agent} />
          ) : (
            <span className='label'>
              <Trans>source</Trans>
            </span>
          )}
          <button
            type='button'
            onClick={() => openHubFile(entry.file)}
            className='w-44 shrink-0 path-link truncate text-left font-mono text-[11.5px] text-fg2'
          >
            {shortPath(entry.file, home)}
          </button>
          <div className='flex min-w-0 flex-1 flex-col gap-1'>
            <span className='truncate font-mono text-[11.5px]'>{targetOf(entry.server)}</span>
            <Secrets values={{ ...entry.server.env, ...entry.server.headers }} />
          </div>
        </li>
      ))}
    </ul>
  )
}

export const McpTable = () => {
  const rows = useHub((state) => state.mcp)
  const agents = useHub((state) => state.agents?.agents ?? [])
  const agent = useHub((state) => state.agent)
  const query = useHub((state) => state.query)
  const selected = useHub((state) => state.server)
  const setServer = useHub((state) => state.setServer)

  const [isAdding, setIsAdding] = useState(false)

  const shown = visibleServers(rows ?? [], query, agent)
  const selectedRow = (rows ?? []).find((row) => row.name === selected) ?? null
  const missing = selectedRow ? agentsMissing(selectedRow, agents) : []
  const source: McpServer | null = selectedRow?.entries[0]?.server ?? null
  const count = rows?.length ?? 0
  return (
    <section className='flex max-h-[45%] min-h-40 shrink-0 flex-col border-b border-line'>
      <div className='flex h-10 shrink-0 items-center gap-3 px-4'>
        <span className='label'>
          <Trans>MCP servers</Trans>
        </span>
        <span className='font-mono text-[11.5px] text-muted-foreground'>
          <Trans>{count} across your agents</Trans>
        </span>
        <span className='flex-1' />
        <Button size='xs' variant='ghost' onClick={() => setIsAdding(true)}>
          <PlusIcon />
          <Trans>Add server</Trans>
        </Button>
        <Button
          size='xs'
          variant='ghost'
          disabled={source === null || missing.length === 0}
          onClick={() => (source ? void reviewServer(source, missing) : undefined)}
        >
          <Trans>Share with all agents</Trans>
        </Button>
      </div>
      <div className='min-h-0 flex-1 overflow-y-auto border-t border-line'>
        <table className='w-full text-[12.5px]'>
          <thead className='sticky top-0 bg-background'>
            <tr className='border-b border-line text-left'>
              <th className='px-4 py-1.5 label'>
                <Trans>Server</Trans>
              </th>
              <th className='py-1.5 label'>
                <Trans>Type</Trans>
              </th>
              <th className='py-1.5 label'>
                <Trans>Command or URL</Trans>
              </th>
              <th className='py-1.5 label'>
                <Trans>Agents</Trans>
              </th>
              <th className='px-4 py-1.5 text-right label'>
                <Trans>State</Trans>
              </th>
            </tr>
          </thead>
          <tbody>
            {shown.map((row) => {
              const server = row.entries[0]?.server
              const isSelected = row.name === selected
              return (
                <Fragment key={row.name}>
                  <tr
                    aria-selected={isSelected}
                    onClick={() => setServer(isSelected ? null : row.name)}
                    className={cn('cursor-pointer border-b border-line hover:bg-raise', isSelected && 'bg-raise')}
                  >
                    <td className='px-4 py-1.5'>
                      <span className='flex items-center gap-2 font-mono'>
                        <StateDot state={row.state} />
                        {row.name}
                      </span>
                    </td>
                    <td className='py-1.5 font-mono text-fg2'>{server?.transport}</td>
                    <td className='max-w-80 truncate py-1.5 font-mono text-fg2'>{server ? targetOf(server) : ''}</td>
                    <td className='py-1.5'>
                      <AgentTags ids={row.entries.flatMap((entry) => (entry.agent ? [entry.agent] : []))} />
                    </td>
                    <td className='px-4 py-1.5 text-right font-mono text-[11.5px] text-fg2'>
                      <StateText state={row.state} />
                    </td>
                  </tr>
                  {isSelected ? (
                    <tr className='border-b border-line'>
                      <td colSpan={5}>
                        <ServerDetail row={row} />
                      </td>
                    </tr>
                  ) : null}
                </Fragment>
              )
            })}
          </tbody>
        </table>
        {shown.length === 0 ? (
          <p className='px-4 py-4 text-[12.5px] text-muted-foreground'>
            <Trans>No MCP servers found.</Trans>
          </p>
        ) : null}
      </div>
      {isAdding ? <AddServerDialog onClose={() => setIsAdding(false)} /> : null}
    </section>
  )
}
