import { Plural, Trans, useLingui } from '@lingui/react/macro'
import { useState } from 'react'
import { Segmented } from '@/components/segmented'
import { Button } from '@/components/ui/button'
import type { HubFile } from '@/lib/ipc'
import { PlusIcon } from 'lucide-react'
import { HOOK_EVENTS, HOOK_VIEWS } from '../constants'
import { findFile, visibleGroups } from '../filter'
import { isFormFormat, parseHooks, sharedScripts } from '../hooks-form'
import { useHub } from '../store'
import { createHubFile } from '../utils'
import { AddHookDialog } from './add-hook-dialog'
import { AgentTag } from './agent-tag'
import { FileList } from './file-list'
import { HookForm } from './hook-form'
import { HubEditor } from './hub-editor'
import { ListColumn, NoFileOpen } from './list-column'

const emptyHooks = (file: HubFile) =>
  file.hookFormat === 'claude' ? '{\n  "hooks": {}\n}\n' : '{\n  "version": 1,\n  "hooks": {}\n}\n'

export const HooksSection = () => {
  const { t } = useLingui()
  const groups = useHub((state) => state.groups.hooks)
  const query = useHub((state) => state.query)
  const agent = useHub((state) => state.agent)
  const open = useHub((state) => state.open)
  const draft = useHub((state) => state.draft)
  const view = useHub((state) => state.hookView)
  const setView = useHub((state) => state.setHookView)
  const agents = useHub((state) => state.agents?.agents ?? [])

  const [isAdding, setIsAdding] = useState(false)

  const shown = visibleGroups(groups ?? [], query, agent)
  const file = findFile(groups, open?.path)
  const format = file?.hookFormat ?? null
  const agentId = file?.readers[0] ?? null
  const agentName = agents.find((candidate) => candidate.id === agentId)?.name ?? ''
  const formFormat = isFormFormat(format) ? format : null
  const rows = formFormat ? parseHooks(draft, formFormat) : null
  const isForm = view === 'form' && rows !== null && formFormat !== null && open !== null
  const events = agentId ? (HOOK_EVENTS[agentId] ?? []) : []
  const scripts = rows ? sharedScripts(rows) : []
  const onlyScript = scripts.length === 1 ? scripts[0] : null
  const hookCount = rows?.length ?? 0
  return (
    <div className='flex min-h-0 min-w-0 flex-1'>
      <ListColumn placeholder={t`Search hooks`}>
        <FileList
          groups={shown}
          detail={(entry) =>
            entry.hooks === null ? null : (
              <span className='shrink-0 font-mono text-[11px] text-muted-foreground'>
                <Plural value={entry.hooks} one='# hook' other='# hooks' />
              </span>
            )
          }
          groupCount={(group) => {
            const total = group.files.reduce((sum, entry) => sum + (entry.hooks ?? 0), 0)
            return <Plural value={total} one='# hook' other='# hooks' />
          }}
          onCreate={(entry) => void createHubFile(entry.path, emptyHooks(entry))}
        />
      </ListColumn>
      {open ? (
        <HubEditor
          actions={
            formFormat ? (
              <>
                <Segmented value={view} options={HOOK_VIEWS} onChange={setView} label={t`Hooks view`} />
                {isForm && events.length > 0 ? (
                  <Button size='sm' variant='secondary' onClick={() => setIsAdding(true)}>
                    <PlusIcon />
                    <Trans>Add hook</Trans>
                  </Button>
                ) : null}
              </>
            ) : null
          }
          meta={
            <>
              <span className='label'>
                <Trans>Runs for</Trans>
              </span>
              {agentId ? <AgentTag id={agentId} /> : null}
              <span>{agentName}</span>
              <span className='flex-1' />
              {rows ? (
                <span className='font-mono text-[11.5px] text-muted-foreground'>
                  <Plural value={hookCount} one='# hook' other='# hooks' />
                  {onlyScript && hookCount > 1 ? (
                    <>
                      {' · '}
                      <Trans>all call {onlyScript}</Trans>
                    </>
                  ) : null}
                </span>
              ) : formFormat ? (
                <span className='text-[12px] text-warn'>
                  <Trans>The form needs valid JSON; fix it in the JSON view.</Trans>
                </span>
              ) : (
                <span className='text-[12px] text-muted-foreground'>
                  <Trans>This hook is a manifest with a handler; edit it as text.</Trans>
                </span>
              )}
            </>
          }
          body={isForm ? <HookForm path={open.path} format={formFormat} rows={rows} /> : undefined}
        />
      ) : (
        <NoFileOpen />
      )}
      {isAdding && formFormat ? (
        <AddHookDialog format={formFormat} events={events} onClose={() => setIsAdding(false)} />
      ) : null}
    </div>
  )
}
