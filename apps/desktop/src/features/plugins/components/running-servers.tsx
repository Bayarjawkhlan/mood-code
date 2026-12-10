import { Trans } from '@lingui/react/macro'
import { useCallback } from 'react'
import { usePolled } from '@/features/activity/utils'
import { baseName } from '@/features/files/paths'
import { useWorkspace } from '@/features/workspace/store'
import { formatSize } from '@/features/worktrees/names'
import { ipc } from '@/lib/ipc'
import type { PluginInfo } from '@/lib/ipc'

// Mounted only inside the open detail dialog, so the servers are measured only while it shows.
export const RunningServers = ({ plugin }: { plugin: PluginInfo }) => {
  const projects = useWorkspace((state) => state.projects)

  const read = useCallback(() => ipc.lspMemory(plugin.id), [plugin.id])
  const { data } = usePolled(read)

  if (data === null) return null
  return (
    <div className='flex flex-col gap-1.5'>
      <h3 className='text-xs font-medium text-muted-foreground'>
        <Trans>Running language servers</Trans>
      </h3>
      {data.length === 0 ? (
        <p className='text-xs text-muted-foreground'>
          <Trans>None now. A server starts when you open a file of this language and stops with its last file.</Trans>
        </p>
      ) : (
        <ul className='divide-y rounded-lg border'>
          {data.map((server) => (
            <li key={`${server.tool}\n${server.root}`} className='flex items-center gap-3 px-3 py-1.5'>
              <span className='min-w-0 flex-1 truncate text-[13px]' title={server.root}>
                {projects.find((project) => project.path === server.root)?.name ?? baseName(server.root)}
              </span>
              <span className='shrink-0 text-xs text-muted-foreground'>
                {plugin.tools.find((tool) => tool.id === server.tool)?.name ?? server.tool}
              </span>
              <span className='w-16 shrink-0 text-right text-xs tabular-nums'>{formatSize(server.memory)}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
