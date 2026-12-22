import { t as translate } from '@lingui/core/macro'
import { Trans, useLingui } from '@lingui/react/macro'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { useNewThread } from '@/features/new-thread/store'
import { copyToClipboard } from '@/features/sidebar/utils'
import { addProjectAt } from '@/features/workspace/utils'
import { inEnglish } from '@/lib/i18n'
import { agentPrompt } from '../prompt'
import type { CreatedPlugin } from '../types'

export const PluginAgentBox = ({ created }: { created: CreatedPlugin | null }) => {
  const { t } = useLingui()
  const [request, setRequest] = useState('')

  const handleStart = () =>
    useNewThread
      .getState()
      .open(created ? addProjectAt(created.path).id : null, agentPrompt(request, created !== null, inEnglish))

  return (
    <section className='flex flex-col gap-3'>
      <div className='flex flex-col gap-1'>
        <h2 id='plugin-agent-title' className='text-sm font-semibold text-foreground'>
          <Trans>Build it with an AI agent</Trans>
        </h2>
        <p className='text-xs text-muted-foreground'>
          <Trans>
            Say what the plugin should do. The prompt carries the whole reference below, so any agent can write it, in
            Mood Code or elsewhere.
          </Trans>
        </p>
      </div>
      <Textarea
        aria-labelledby='plugin-agent-title'
        value={request}
        onChange={(event) => setRequest(event.target.value)}
        placeholder={t`A tool that shows open GitHub issues of this repository, grouped by label`}
        rows={4}
      />
      <div className='flex flex-wrap items-center gap-2'>
        <Button size='sm' onClick={handleStart}>
          <Trans>Start a thread</Trans>
        </Button>
        <Button
          size='sm'
          variant='outline'
          onClick={() => void copyToClipboard(agentPrompt(request, false, inEnglish), translate`Prompt`)}
        >
          <Trans>Copy prompt</Trans>
        </Button>
        <p className='text-xs text-muted-foreground'>
          {created ? (
            <Trans>The thread starts in the folder of {created.name}.</Trans>
          ) : (
            <Trans>Nothing is sent until you press Start thread in the dialog.</Trans>
          )}
        </p>
      </div>
    </section>
  )
}
