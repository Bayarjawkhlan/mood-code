import { Trans, useLingui } from '@lingui/react/macro'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { PageHeader } from '@/features/shell/components/page-header'
import { useDateFormat } from '@/lib/dates'
import { useTranslate } from '@/lib/i18n'
import { cn } from '@/lib/utils'
import { ArrowLeftIcon, PlusIcon } from 'lucide-react'
import { matchesSearch } from '../arrange'
import { TEMPLATE_GROUPS } from '../constants'
import { eventLabel, repeatLabel } from '../labels'
import { useSchedules } from '../store'
import { SCHEDULE_TEMPLATES } from '../templates'
import type { ScheduleTemplate } from '../types'
import { openNewSchedule, templateDraft } from '../utils'
import { InstructionsView } from './instructions-view'

export const GalleryPage = () => {
  const { t } = useLingui()
  const translate = useTranslate()
  const openGallery = useSchedules((state) => state.openGallery)
  useDateFormat()

  const [search, setSearch] = useState('')
  const [chosenId, setChosenId] = useState<string | null>(null)

  const groups = TEMPLATE_GROUPS.map((group) => ({
    ...group,
    templates: SCHEDULE_TEMPLATES.filter(
      (template) =>
        template.group === group.id &&
        matchesSearch(
          [translate(group.label), translate(template.name), translate(template.description), triggerLabel(template)],
          search
        )
    )
  })).filter((group) => group.templates.length > 0)
  const found = groups.flatMap((group) => group.templates)
  const chosen = found.find((template) => template.id === chosenId) ?? found[0] ?? null
  return (
    <div className='flex h-full min-w-0 flex-col bg-background'>
      <PageHeader>
        <button
          type='button'
          aria-label={t`Back to the automations`}
          onClick={() => openGallery(false)}
          className='icon-action'
        >
          <ArrowLeftIcon />
        </button>
        <h1 className='min-w-0 flex-1 truncate text-lg leading-6 font-semibold text-foreground'>
          <Trans>Templates</Trans>
        </h1>
        <Input
          type='search'
          autoFocus
          value={search}
          placeholder={t`Search templates`}
          aria-label={t`Search templates`}
          onChange={(event) => setSearch(event.target.value)}
          className='h-7 w-56 md:text-[13px]'
        />
        <Button size='sm' variant='outline' onClick={() => openNewSchedule()}>
          <PlusIcon data-icon='inline-start' />
          <Trans>Start empty</Trans>
        </Button>
      </PageHeader>
      <div className='flex min-h-0 flex-1'>
        <div className='w-96 shrink-0 overflow-y-auto border-r border-line pb-6'>
          {groups.length === 0 ? (
            <p className='px-5 py-5 text-[13px] text-muted-foreground'>
              <Trans>No template matches.</Trans>
            </p>
          ) : null}
          {groups.map((group) => (
            <section key={group.id} aria-label={translate(group.label)}>
              <h2 className='px-5 pt-5 pb-2 label'>{translate(group.label)}</h2>
              <ul>
                {group.templates.map((template) => (
                  <li key={template.id} className='border-t border-line last:border-b'>
                    <button
                      type='button'
                      aria-current={template.id === chosen?.id ? 'true' : undefined}
                      onClick={() => setChosenId(template.id)}
                      className={cn(
                        'flex w-full flex-col gap-0.5 px-5 py-2.5 text-left hover:bg-raise focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-inset',
                        template.id === chosen?.id && 'bg-raise'
                      )}
                    >
                      <span className='text-[13.5px] text-foreground'>{translate(template.name)}</span>
                      <span className='text-[12.5px] text-fg2'>{translate(template.description)}</span>
                      <span className='font-mono text-[11px] text-muted-foreground'>{triggerLabel(template)}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
        {chosen ? <TemplatePreview key={chosen.id} template={chosen} /> : null}
      </div>
    </div>
  )
}

const triggerLabel = ({ triggers }: ScheduleTemplate) =>
  triggers
    .map((when) =>
      when.type === 'schedule' ? repeatLabel(when.repeat) : when.type === 'github' ? eventLabel(when.event) : ''
    )
    .filter(Boolean)
    .join(' · ')

const TemplatePreview = ({ template }: { template: ScheduleTemplate }) => {
  const { t } = useLingui()
  const translate = useTranslate()

  const where = {
    none: t`Without a project`,
    checkout: t`In the project’s own folder`,
    worktree: t`In a new worktree per run`
  }[template.workspace]
  const check = template.settings?.check?.command
  return (
    <section aria-label={translate(template.name)} className='min-w-0 flex-1 overflow-y-auto'>
      <div className='mx-auto flex max-w-[44rem] flex-col gap-6 px-7 py-7'>
        <div className='flex items-start gap-4'>
          <div className='flex min-w-0 flex-1 flex-col gap-1'>
            <h2 className='text-[17px] font-semibold text-foreground'>{translate(template.name)}</h2>
            <p className='text-[13px] text-fg2'>{translate(template.description)}</p>
          </div>
          <Button size='sm' onClick={() => openNewSchedule(templateDraft(template))}>
            <Trans>Use template</Trans>
          </Button>
        </div>
        <dl className='grid grid-cols-[112px_minmax(0,1fr)] gap-x-4 gap-y-2 text-[13px]'>
          <dt className='text-muted-foreground'>
            <Trans>When</Trans>
          </dt>
          <dd>{triggerLabel(template)}</dd>
          <dt className='text-muted-foreground'>
            <Trans>Where</Trans>
          </dt>
          <dd>
            {where}
            {template.workspace === 'none' ? null : (
              <span className='text-muted-foreground'>
                {' '}
                <Trans>(you pick the project)</Trans>
              </span>
            )}
          </dd>
          {check ? (
            <>
              <dt className='text-muted-foreground'>
                <Trans>Check first</Trans>
              </dt>
              <dd className='font-mono text-[12px] break-all'>{check}</dd>
            </>
          ) : null}
        </dl>
        <div className='flex flex-col gap-2 border-t border-line pt-5'>
          <h3 className='label'>
            <Trans>Instructions</Trans>
          </h3>
          <InstructionsView text={translate(template.instructions)} />
        </div>
      </div>
    </section>
  )
}
