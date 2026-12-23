import { Trans, useLingui } from '@lingui/react/macro'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { useNewThread } from '@/features/new-thread/store'
import { SettingsCard, SettingsGroupHeading } from '@/features/settings/components/settings-card'
import type { SettingsRowDef } from '@/features/settings/types'
import { copyToClipboard } from '@/features/sidebar/utils'
import { useTranslate } from '@/lib/i18n'
import { CopyIcon } from 'lucide-react'
import { ORCHESTRATION_GUIDES } from '../guides'
import type { OrchestrationGuide } from '../guides'
import { OrchestrationToolsCard } from './orchestration-tools-card'

type OrchestrationSectionProps = { rows: ReadonlyArray<SettingsRowDef> }

export const OrchestrationSection = ({ rows }: OrchestrationSectionProps) => (
  <div className='flex flex-col gap-8'>
    <OrchestrationToolsCard />
    <SettingsCard rows={rows} />
    <GuideCards />
  </div>
)

const GuideCards = () => {
  const { t } = useLingui()
  const translate = useTranslate()

  const [open, setOpen] = useState<OrchestrationGuide | null>(null)

  const handleStart = (prompt: string) => {
    setOpen(null)
    useNewThread.getState().open(null, prompt)
  }

  const prompt = open ? translate(open.prompt) : ''
  return (
    <section aria-label={t`How to use it`} className='flex flex-col gap-2'>
      <SettingsGroupHeading>
        <Trans>How to use it</Trans>
      </SettingsGroupHeading>
      <p className='text-[12.5px] text-muted-foreground'>
        <Trans>Prompts to start from. Fill in the part in brackets before you send one.</Trans>
      </p>
      <div className='grid gap-2 pt-1 sm:grid-cols-2'>
        {ORCHESTRATION_GUIDES.map((guide) => (
          <button
            key={guide.id}
            type='button'
            onClick={() => setOpen(guide)}
            className='flex items-start gap-2.5 rounded-sm border border-line px-3 py-2.5 text-left focus-ring hover:bg-raise/60'
          >
            <guide.icon aria-hidden className='mt-0.5 size-4 shrink-0 text-muted-foreground' />
            <span className='flex min-w-0 flex-col gap-0.5'>
              <span className='text-[13px] font-medium text-foreground'>{translate(guide.title)}</span>
              <span className='text-xs text-pretty text-muted-foreground'>{translate(guide.description)}</span>
            </span>
          </button>
        ))}
      </div>
      <Dialog
        open={open !== null}
        onOpenChange={(isOpen) => {
          if (!isOpen) setOpen(null)
        }}
      >
        {open ? (
          <DialogContent className='sm:max-w-xl'>
            <DialogHeader>
              <DialogTitle>{translate(open.title)}</DialogTitle>
              <DialogDescription>{translate(open.description)}</DialogDescription>
            </DialogHeader>
            <pre className='max-h-[50vh] overflow-y-auto rounded-sm border border-line bg-raise px-3 py-2.5 font-sans text-[13px] leading-5 whitespace-pre-wrap select-text'>
              {prompt}
            </pre>
            <DialogFooter>
              <Button variant='secondary' size='sm' onClick={() => void copyToClipboard(prompt, t`Prompt`)}>
                <CopyIcon data-icon='inline-start' />
                <Trans>Copy</Trans>
              </Button>
              <Button size='sm' onClick={() => handleStart(prompt)}>
                <Trans>Start a thread</Trans>
              </Button>
            </DialogFooter>
          </DialogContent>
        ) : null}
      </Dialog>
    </section>
  )
}
