import { Plural, Trans, useLingui } from '@lingui/react/macro'
import { Segmented } from '@/components/segmented'
import { baseName } from '@/features/files/paths'
import type { HubFile, HubFormat } from '@/lib/ipc'
import { CheckIcon, TriangleAlertIcon } from 'lucide-react'
import { findFile, visibleGroups } from '../filter'
import { useHub } from '../store'
import { createHubFile } from '../utils'
import { AgentTags } from './agent-tag'
import { FileList } from './file-list'
import { HubEditor } from './hub-editor'
import { ListColumn, NoFileOpen } from './list-column'
import { McpTable } from './mcp-table'

const starter = (file: HubFile) => {
  const name = baseName(file.path)
  if (name.endsWith('.toml') || name.endsWith('.yaml')) return ''
  return file.isSource || name.includes('mcp') ? '{\n  "mcpServers": {}\n}\n' : '{}\n'
}

const isValidJson = (text: string) => {
  if (text.trim() === '') return true
  try {
    JSON.parse(text)
    return true
  } catch {
    return false
  }
}

const FormatCheck = ({ format, text }: { format: HubFormat; text: string }) => {
  switch (format) {
    case 'json':
      return isValidJson(text) ? (
        <span className='flex items-center gap-1 font-mono text-[11.5px] text-ok'>
          <CheckIcon className='size-3.5' />
          <Trans>valid JSON</Trans>
        </span>
      ) : (
        <span className='flex items-center gap-1 font-mono text-[11.5px] text-bad'>
          <TriangleAlertIcon className='size-3.5' />
          <Trans>JSON does not parse</Trans>
        </span>
      )
    case 'jsonc':
      return (
        <span className='font-mono text-[11.5px] text-muted-foreground'>
          <Trans>JSON with comments · checked when you save</Trans>
        </span>
      )
    case 'toml':
      return (
        <span className='font-mono text-[11.5px] text-muted-foreground'>
          <Trans>TOML · checked when you save</Trans>
        </span>
      )
    case 'yaml':
      return (
        <span className='font-mono text-[11.5px] text-muted-foreground'>
          <Trans>YAML · checked when you save</Trans>
        </span>
      )
    case 'json5':
      return (
        <span className='font-mono text-[11.5px] text-muted-foreground'>
          <Trans>JSON5 · not checked</Trans>
        </span>
      )
    case 'markdown':
      return null
  }
}

export const ConfigsSection = () => {
  const { t } = useLingui()
  const groups = useHub((state) => state.groups.configs)
  const rows = useHub((state) => state.mcp)
  const query = useHub((state) => state.query)
  const agent = useHub((state) => state.agent)
  const view = useHub((state) => state.configView)
  const setView = useHub((state) => state.setConfigView)
  const open = useHub((state) => state.open)
  const draft = useHub((state) => state.draft)
  const setServer = useHub((state) => state.setServer)
  const selected = useHub((state) => state.server)

  const shown = visibleGroups(groups ?? [], query, agent)
  const file = findFile(groups, open?.path)
  const serverCount = rows?.length ?? 0
  const options = [
    { id: 'files', label: t`Files` },
    { id: 'mcp', label: t`MCP servers ${serverCount}` }
  ] as const
  return (
    <div className='flex min-h-0 min-w-0 flex-1'>
      <ListColumn
        placeholder={t`Search configs`}
        top={<Segmented value={view} options={options} onChange={setView} className='w-full *:flex-1' />}
      >
        {view === 'files' ? (
          <FileList
            groups={shown}
            detail={(entry) =>
              entry.isSource ? (
                <span className='shrink-0 font-mono text-[11px] text-muted-foreground'>
                  <Trans>source</Trans>
                </span>
              ) : entry.mcp === null ? null : (
                <span className='shrink-0 font-mono text-[11px] text-muted-foreground'>{entry.mcp} MCP</span>
              )
            }
            groupCount={(group) => (
              <Plural value={group.files.filter((entry) => entry.exists).length} one='# file' other='# files' />
            )}
            onCreate={(entry) => void createHubFile(entry.path, starter(entry))}
          />
        ) : (
          <ul className='flex flex-col gap-0.5 p-2'>
            {(rows ?? []).map((row) => (
              <li key={row.name}>
                <button
                  type='button'
                  aria-current={row.name === selected ? 'true' : undefined}
                  onClick={() => setServer(row.name === selected ? null : row.name)}
                  className='flex h-8 w-full items-center gap-2 rounded-sm px-2.5 text-left font-mono text-[12.5px] text-fg2 hover:bg-raise hover:text-foreground aria-[current=true]:bg-raise aria-[current=true]:text-foreground'
                >
                  <span className='flex-1 truncate'>{row.name}</span>
                  <AgentTags ids={row.entries.flatMap((entry) => (entry.agent ? [entry.agent] : []))} />
                </button>
              </li>
            ))}
          </ul>
        )}
      </ListColumn>
      <div className='flex min-h-0 min-w-0 flex-1 flex-col'>
        <McpTable />
        {open ? (
          <HubEditor
            meta={
              <>
                <FormatCheck format={open.format} text={draft} />
                <AgentTags ids={file?.readers ?? []} />
                {file?.mcp ? (
                  <span className='text-muted-foreground'>
                    <Plural value={file.mcp} one='# MCP server' other='# MCP servers' />
                  </span>
                ) : null}
              </>
            }
          />
        ) : (
          <NoFileOpen />
        )}
      </div>
    </div>
  )
}
