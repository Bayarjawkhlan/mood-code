import { Trans } from '@lingui/react/macro'
import { useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { ReviewText } from '@/features/bots/components/review-text'
import type { PluginAutomation } from '@/features/user-plugins/contributions'
import { ipc } from '@/lib/ipc'
import { templateWhenLabel, templateWhereLabel } from '../labels'
import { errorText, openTemplate } from '../utils'

export const PluginTemplatePreview = ({ item }: { item: PluginAutomation }) => {
  const { pluginId, pluginName, template, when } = item

  const [instructions, setInstructions] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let isCurrent = true
    ipc
      .userPluginAutomation(pluginId, template.id)
      .then((text) => {
        if (isCurrent) setInstructions(text)
      })
      .catch((caught: unknown) => {
        if (isCurrent) setError(errorText(caught))
      })
    return () => {
      isCurrent = false
    }
  }, [pluginId, template.id])

  const handleUse = () => {
    if (instructions === null) return
    openTemplate({
      name: template.title,
      description: template.description,
      instructions,
      triggers: [when],
      workspace: template.workspace
    })
  }

  return (
    <section aria-label={template.title} className='min-w-0 flex-1 overflow-y-auto'>
      <div className='mx-auto flex max-w-[44rem] flex-col gap-6 px-7 py-7'>
        <div className='flex items-start gap-4'>
          <div className='flex min-w-0 flex-1 flex-col gap-1'>
            <h2 className='text-[17px] font-semibold wrap-anywhere text-foreground'>{template.title}</h2>
            <p className='text-[13px] wrap-anywhere text-fg2'>{template.description}</p>
          </div>
          <Button size='sm' disabled={instructions === null} onClick={handleUse}>
            <Trans>Use template</Trans>
          </Button>
        </div>
        <dl className='grid grid-cols-[112px_minmax(0,1fr)] gap-x-4 gap-y-2 text-[13px]'>
          <dt className='text-muted-foreground'>
            <Trans>Plugin</Trans>
          </dt>
          <dd className='wrap-anywhere'>{pluginName}</dd>
          <dt className='text-muted-foreground'>
            <Trans>When</Trans>
          </dt>
          <dd>{templateWhenLabel([when])}</dd>
          <dt className='text-muted-foreground'>
            <Trans>Where</Trans>
          </dt>
          <dd>
            {templateWhereLabel(template.workspace)}
            {template.workspace === 'none' ? null : (
              <span className='text-muted-foreground'>
                {' '}
                <Trans>(you pick the project)</Trans>
              </span>
            )}
          </dd>
        </dl>
        <div className='flex flex-col gap-2 border-t border-line pt-5'>
          <h3 className='label'>
            <Trans>Instructions</Trans>
          </h3>
          <p className='text-[12.5px] text-muted-foreground'>
            <Trans>The plugin’s author wrote these. Read them before you save the automation.</Trans>
          </p>
          {instructions === null ? null : <ReviewText text={instructions} />}
          {error === null ? null : (
            <p role='alert' className='text-[12.5px] wrap-anywhere text-bad'>
              {error}
            </p>
          )}
        </div>
      </div>
    </section>
  )
}
