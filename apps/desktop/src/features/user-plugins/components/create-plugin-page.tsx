import { Trans, useLingui } from '@lingui/react/macro'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { PageHeader } from '@/features/shell/components/page-header'
import { ArrowLeftIcon } from 'lucide-react'
import { useUserPlugins } from '../store'
import type { CreatedPlugin } from '../types'
import { PluginAgentBox } from './plugin-agent-box'
import { PluginReference } from './plugin-reference'
import { PluginTemplateForm } from './plugin-template-form'

export const CreatePluginPage = () => {
  const { t } = useLingui()
  const setCreating = useUserPlugins((state) => state.setCreating)
  const [created, setCreated] = useState<CreatedPlugin | null>(null)

  return (
    <div className='flex h-full min-w-0 flex-col'>
      <PageHeader>
        <Button variant='ghost' size='icon-sm' aria-label={t`Back to plugins`} onClick={() => setCreating(false)}>
          <ArrowLeftIcon />
        </Button>
        <div className='flex min-w-0 flex-col'>
          <h1 className='text-lg leading-6 font-semibold text-foreground'>
            <Trans>Create a plugin</Trans>
          </h1>
          <p className='truncate font-mono text-[11.5px] text-muted-foreground'>
            <Trans>A folder with a manifest: tools, themes, formatters, language servers, commands and prompts</Trans>
          </p>
        </div>
      </PageHeader>
      <div className='min-h-0 flex-1 overflow-y-auto pb-12'>
        <div className='flex max-w-3xl flex-col gap-10 px-7 pt-6'>
          <PluginTemplateForm created={created} onCreated={setCreated} />
          <PluginAgentBox created={created} />
          <PluginReference />
        </div>
      </div>
    </div>
  )
}
