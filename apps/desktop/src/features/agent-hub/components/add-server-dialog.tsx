import { Trans, useLingui } from '@lingui/react/macro'
import { useState } from 'react'
import type { FormEvent } from 'react'
import { Segmented } from '@/components/segmented'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import type { HubAgentId } from '@/lib/ipc'
import { EMPTY_SERVER, isServerReady, toServer } from '../server-form'
import type { ServerDraft } from '../server-form'
import { useHub } from '../store'
import { reviewServer } from '../utils'
import { AgentTag } from './agent-tag'

const TRANSPORTS = [
  { id: 'stdio', label: 'stdio' },
  { id: 'http', label: 'http' }
] as const

export const AddServerDialog = ({ onClose }: { onClose: () => void }) => {
  const { t } = useLingui()
  const agents = useHub((state) => state.agents?.agents ?? [])

  const writable = agents.filter((agent) => agent.mcp !== null && agent.id !== 'hermes' && agent.id !== 'openclaw')
  const [draft, setDraft] = useState<ServerDraft>(EMPTY_SERVER)
  const [chosen, setChosen] = useState<Array<HubAgentId>>(() => writable.map((agent) => agent.id))
  const [isPreparing, setIsPreparing] = useState(false)

  const change = (patch: Partial<ServerDraft>) => setDraft((current) => ({ ...current, ...patch }))

  const handleToggle = (id: HubAgentId, isChecked: boolean) =>
    setChosen((current) => (isChecked ? [...current, id] : current.filter((other) => other !== id)))

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault()
    if (!isServerReady(draft) || chosen.length === 0) return
    setIsPreparing(true)
    const isReady = await reviewServer(toServer(draft), chosen)
    setIsPreparing(false)
    if (isReady) onClose()
  }

  const isHttp = draft.transport === 'http'
  return (
    <Dialog open onOpenChange={(isOpen) => (isOpen ? null : onClose())}>
      <DialogContent className='sm:max-w-lg'>
        <form onSubmit={(event) => void handleSubmit(event)} className='flex flex-col gap-3'>
          <DialogHeader>
            <DialogTitle>
              <Trans>Add MCP server</Trans>
            </DialogTitle>
            <DialogDescription>
              <Trans>Written to each chosen agent’s config in its own format, after you review it.</Trans>
            </DialogDescription>
          </DialogHeader>
          <div className='flex items-center gap-2'>
            <Input
              autoFocus
              value={draft.name}
              onChange={(event) => change({ name: event.target.value })}
              placeholder={t`Name, for example context7`}
              aria-label={t`Server name`}
              spellCheck={false}
              autoComplete='off'
              className='font-mono'
            />
            <Segmented
              value={draft.transport}
              options={TRANSPORTS}
              onChange={(transport) => change({ transport })}
              label={t`Type`}
            />
          </div>
          {isHttp ? (
            <>
              <Input
                value={draft.url}
                onChange={(event) => change({ url: event.target.value })}
                placeholder='https://mcp.example.com/mcp'
                aria-label={t`URL`}
                spellCheck={false}
                autoComplete='off'
                className='font-mono'
              />
              <Textarea
                value={draft.headers}
                onChange={(event) => change({ headers: event.target.value })}
                placeholder={t`Headers, one per line: Authorization: Bearer …`}
                aria-label={t`Headers`}
                spellCheck={false}
                className='min-h-16 font-mono text-[12px]'
              />
            </>
          ) : (
            <>
              <div className='flex items-center gap-2'>
                <Input
                  value={draft.command}
                  onChange={(event) => change({ command: event.target.value })}
                  placeholder='npx'
                  aria-label={t`Command`}
                  spellCheck={false}
                  autoComplete='off'
                  className='w-32 font-mono'
                />
                <Input
                  value={draft.args}
                  onChange={(event) => change({ args: event.target.value })}
                  placeholder='-y @playwright/mcp@latest'
                  aria-label={t`Arguments`}
                  spellCheck={false}
                  autoComplete='off'
                  className='flex-1 font-mono'
                />
              </div>
              <Textarea
                value={draft.env}
                onChange={(event) => change({ env: event.target.value })}
                placeholder={t`Environment, one per line: API_KEY=…`}
                aria-label={t`Environment`}
                spellCheck={false}
                className='min-h-16 font-mono text-[12px]'
              />
            </>
          )}
          <fieldset className='flex flex-col gap-1.5'>
            <legend className='pb-1.5 label'>
              <Trans>Agents</Trans>
            </legend>
            <div className='grid grid-cols-2 gap-1.5'>
              {writable.map((agent) => (
                <label key={agent.id} className='flex items-center gap-2 text-[13px]'>
                  <Checkbox
                    checked={chosen.includes(agent.id)}
                    onCheckedChange={(checked) => handleToggle(agent.id, checked === true)}
                  />
                  <AgentTag id={agent.id} />
                  {agent.name}
                </label>
              ))}
            </div>
          </fieldset>
          <DialogFooter>
            <Button type='button' variant='secondary' onClick={onClose}>
              <Trans>Cancel</Trans>
            </Button>
            <Button type='submit' disabled={!isServerReady(draft) || chosen.length === 0 || isPreparing}>
              <Trans>Review…</Trans>
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
