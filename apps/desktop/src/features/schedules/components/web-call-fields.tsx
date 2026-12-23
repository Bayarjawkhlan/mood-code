import { Trans, useLingui } from '@lingui/react/macro'
import { useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { ipc } from '@/lib/ipc'
import { CopyIcon } from 'lucide-react'
import { useSchedules } from '../store'

const CALLS_PER_HOUR = 30

const copy = (text: string, done: string) =>
  navigator.clipboard
    .writeText(text)
    .then(() => toast.success(done))
    .catch((error: unknown) => toast.error(String(error)))

const callCommand = (url: string, token: string) =>
  `curl -X POST ${url} \\\n  -H "Authorization: Bearer ${token}" \\\n  -H "Content-Type: application/json" \\\n  -d '{"text": "…"}'`

export const WebCallFields = ({ scheduleId }: { scheduleId: string | null }) => {
  const { t } = useLingui()
  const webCall = useSchedules((state) => state.status?.webCall)
  const hasToken = useSchedules((state) => scheduleId !== null && (state.status?.tokens.includes(scheduleId) ?? false))
  const isSaved = useSchedules((state) =>
    state.schedules.some(
      (schedule) => schedule.id === scheduleId && schedule.triggers.some(({ when }) => when.type === 'webCall')
    )
  )

  const [token, setToken] = useState<string | null>(null)

  if (scheduleId === null || !isSaved) {
    return (
      <p className='text-[12.5px] text-muted-foreground'>
        <Trans>
          Another program on this Mac can start it with a web request. After you save, this card shows the address and
          makes the secret token.
        </Trans>
      </p>
    )
  }

  const handleToken = async () => {
    try {
      setToken(await ipc.automationTokenNew(scheduleId))
    } catch (error) {
      toast.error(String(error))
    }
  }

  const port = webCall?.port ?? null
  const url = port === null ? null : `http://127.0.0.1:${port}/automations/${scheduleId}/run`
  return (
    <div className='flex flex-col gap-3 text-[13px]'>
      {url === null ? (
        <p className='text-[12.5px] text-muted-foreground'>
          <Trans>The address shows here once the automation is on.</Trans>
        </p>
      ) : (
        <div className='flex flex-col gap-1.5'>
          <span className='text-[12.5px] text-fg2'>
            <Trans>Address</Trans>
          </span>
          <Copyable text={url} label={t`Copy the address`} done={t`Copied the address`} />
        </div>
      )}
      {token === null ? (
        <div className='flex flex-wrap items-center gap-2'>
          <Button type='button' size='sm' variant='outline' onClick={() => void handleToken()}>
            {hasToken ? <Trans>Replace the token</Trans> : <Trans>Create a token</Trans>}
          </Button>
          <span className='text-[12px] text-muted-foreground'>
            {hasToken ? (
              <Trans>The current one stops working. Only its hash is stored, so it cannot be shown again.</Trans>
            ) : (
              <Trans>Calls are refused until there is a token.</Trans>
            )}
          </span>
        </div>
      ) : (
        <div className='flex flex-col gap-1.5'>
          <span className='text-[12.5px] text-fg2'>
            <Trans>Token, shown only this once</Trans>
          </span>
          <Copyable text={token} label={t`Copy the token`} done={t`Copied the token`} />
          {url === null ? null : (
            <Button
              type='button'
              size='sm'
              variant='ghost'
              className='w-fit'
              onClick={() => void copy(callCommand(url, token), t`Copied the command`)}
            >
              <CopyIcon data-icon='inline-start' />
              <Trans>Copy as a curl command</Trans>
            </Button>
          )}
        </div>
      )}
      {webCall?.message ? <p className='text-[12px] text-bad'>{webCall.message}</p> : null}
      <p className='text-[12px] text-muted-foreground'>
        <Trans>
          Only programs on this Mac can reach it, at most {CALLS_PER_HOUR} times an hour. The text they send reaches the
          agent marked as outside content.
        </Trans>
      </p>
    </div>
  )
}

type CopyableProps = { text: string; label: string; done: string }

const Copyable = ({ text, label, done }: CopyableProps) => (
  <span className='flex items-center gap-1 rounded-[3px] border border-line py-1 pr-1 pl-2'>
    <code className='min-w-0 flex-1 truncate font-mono text-[11.5px] select-text' title={text}>
      {text}
    </code>
    <button
      type='button'
      aria-label={label}
      title={label}
      onClick={() => void copy(text, done)}
      className='icon-action'
    >
      <CopyIcon />
    </button>
  </span>
)
