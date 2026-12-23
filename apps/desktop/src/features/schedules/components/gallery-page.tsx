import { Trans, useLingui } from '@lingui/react/macro'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { PageHeader } from '@/features/shell/components/page-header'
import { automationTemplates } from '@/features/user-plugins/contributions'
import type { PluginAutomation } from '@/features/user-plugins/contributions'
import { useUserPlugins } from '@/features/user-plugins/store'
import { useDateFormat } from '@/lib/dates'
import { useTranslate } from '@/lib/i18n'
import { cn } from '@/lib/utils'
import { ArrowLeftIcon, PlusIcon } from 'lucide-react'
import { matchesSearch } from '../arrange'
import { TEMPLATE_GROUPS } from '../constants'
import { templateWhenLabel, templateWhereLabel } from '../labels'
import { useSchedules } from '../store'
import { SCHEDULE_TEMPLATES } from '../templates'
import type { ScheduleTemplate } from '../types'
import { openNewSchedule, openTemplate } from '../utils'
import { InstructionsView } from './instructions-view'
import { PluginTemplatePreview } from './plugin-template-preview'

export const GalleryPage = () => {
  const { t } = useLingui()
  const translate = useTranslate()
  const openGallery = useSchedules((state) => state.openGallery)
  const plugins = useUserPlugins((state) => state.plugins)
  useDateFormat()

  const [search, setSearch] = useState('')
  const [chosenId, setChosenId] = useState<string | null>(null)

  const groups = TEMPLATE_GROUPS.map((group) => ({
    ...group,
    templates: SCHEDULE_TEMPLATES.filter(
      (template) =>
        template.group === group.id &&
        matchesSearch(
          [
            translate(group.label),
            translate(template.name),
            translate(template.description),
            templateWhenLabel(template.triggers)
          ],
          search
        )
    )
  })).filter((group) => group.templates.length > 0)
  const fromPlugins = automationTemplates(plugins).filter(({ pluginName, template, when }) =>
    matchesSearch([template.title, template.description, pluginName, templateWhenLabel([when])], search)
  )
  const found = groups.flatMap((group) => group.templates)
  const chosenPlugin =
    fromPlugins.find((item) => pluginRowId(item) === chosenId) ?? (found.length === 0 ? fromPlugins[0] : undefined)
  const chosen = chosenPlugin ? null : (found.find((template) => template.id === chosenId) ?? found[0] ?? null)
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
          {groups.length + fromPlugins.length === 0 ? (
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
                    <TemplateRow
                      name={translate(template.name)}
                      line={translate(template.description)}
                      note={templateWhenLabel(template.triggers)}
                      isChosen={template.id === chosen?.id}
                      onChoose={() => setChosenId(template.id)}
                    />
                  </li>
                ))}
              </ul>
            </section>
          ))}
          {fromPlugins.length > 0 ? (
            <section aria-label={t`From plugins`}>
              <h2 className='px-5 pt-5 pb-2 label'>
                <Trans>From plugins</Trans>
              </h2>
              <ul>
                {fromPlugins.map((item) => (
                  <li key={item.key} className='border-t border-line last:border-b'>
                    <TemplateRow
                      name={item.template.title}
                      line={item.template.description}
                      note={`${templateWhenLabel([item.when])} · ${item.pluginName}`}
                      isChosen={item === chosenPlugin}
                      onChoose={() => setChosenId(pluginRowId(item))}
                    />
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
        </div>
        {chosen ? <TemplatePreview key={chosen.id} template={chosen} /> : null}
        {chosenPlugin ? (
          <PluginTemplatePreview key={`${chosenPlugin.key}@${chosenPlugin.revision}`} item={chosenPlugin} />
        ) : null}
      </div>
    </div>
  )
}

const pluginRowId = ({ key }: PluginAutomation) => `plugin:${key}`

type TemplateRowProps = { name: string; line: string; note: string; isChosen: boolean; onChoose: () => void }

const TemplateRow = ({ name, line, note, isChosen, onChoose }: TemplateRowProps) => (
  <button
    type='button'
    aria-current={isChosen ? 'true' : undefined}
    onClick={onChoose}
    className={cn(
      'flex w-full flex-col gap-0.5 px-5 py-2.5 text-left hover:bg-raise focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-inset',
      isChosen && 'bg-raise'
    )}
  >
    <span className='text-[13.5px] wrap-anywhere text-foreground'>{name}</span>
    <span className='text-[12.5px] wrap-anywhere text-fg2'>{line}</span>
    <span className='font-mono text-[11px] wrap-anywhere text-muted-foreground'>{note}</span>
  </button>
)

const TemplatePreview = ({ template }: { template: ScheduleTemplate }) => {
  const translate = useTranslate()

  const filled = {
    ...template,
    name: translate(template.name),
    description: translate(template.description),
    instructions: translate(template.instructions)
  }
  const check = template.settings?.check?.command
  return (
    <section aria-label={filled.name} className='min-w-0 flex-1 overflow-y-auto'>
      <div className='mx-auto flex max-w-[44rem] flex-col gap-6 px-7 py-7'>
        <div className='flex items-start gap-4'>
          <div className='flex min-w-0 flex-1 flex-col gap-1'>
            <h2 className='text-[17px] font-semibold text-foreground'>{filled.name}</h2>
            <p className='text-[13px] text-fg2'>{filled.description}</p>
          </div>
          <Button size='sm' onClick={() => openTemplate(filled)}>
            <Trans>Use template</Trans>
          </Button>
        </div>
        <dl className='grid grid-cols-[112px_minmax(0,1fr)] gap-x-4 gap-y-2 text-[13px]'>
          <dt className='text-muted-foreground'>
            <Trans>When</Trans>
          </dt>
          <dd>{templateWhenLabel(template.triggers)}</dd>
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
          <InstructionsView text={filled.instructions} />
        </div>
      </div>
    </section>
  )
}
