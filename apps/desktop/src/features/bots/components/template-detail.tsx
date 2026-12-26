import { Trans, useLingui } from '@lingui/react/macro'
import type { ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { useDateFormat } from '@/lib/dates'
import { useTranslate } from '@/lib/i18n'
import type { LucideIcon } from 'lucide-react'
import { ActivityIcon, BookOpenIcon, CheckIcon, CircleAlertIcon, ClockIcon, PlugIcon } from 'lucide-react'
import { connectorState, isConnectedOnly } from '../connectors'
import type { ConnectorFacts } from '../connectors'
import { starterWhenLabel } from '../starter-labels'
import { CONNECTORS, TEMPLATE_CATEGORIES } from '../templates/constants'
import { skillLabel } from '../templates/skills'
import type { BotTemplate, Connector } from '../types'
import { BotAvatar } from './bot-avatar'
import { ConnectorHelp } from './connector-help'

type TemplateDetailProps = {
  template: BotTemplate
  facts: ConnectorFacts
  isFocused: boolean
  onUse: () => void
}

export const TemplateDetail = ({ template, facts, isFocused, onUse }: TemplateDetailProps) => {
  const { t } = useLingui()
  const translate = useTranslate()
  useDateFormat()

  const name = translate(template.name)
  const category = TEMPLATE_CATEGORIES.find((item) => item.id === template.category)
  const missing = template.connectors.filter((connector) => connectorState(connector, facts) === 'missing')
  const noted = template.connectors.filter((connector) => isConnectedOnly(connector, facts))
  const connectors = [
    ...template.connectors.map((id) => ({ id, isOptional: false })),
    ...(template.alsoUses ?? []).map((id) => ({ id, isOptional: true }))
  ]
  return (
    <section aria-label={t`About ${name}`} className='flex min-h-0 flex-1 flex-col'>
      <div className='flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto px-6 py-5'>
        <header className='flex items-center gap-4'>
          <BotAvatar face={template.face} size='2xl' />
          <div className='flex min-w-0 flex-col gap-1'>
            <h3 className='text-lg leading-6 font-medium'>{name}</h3>
            <p className='label'>{category ? translate(category.label) : null}</p>
          </div>
        </header>
        <p className='text-[13.5px]'>{translate(template.line)}</p>
        {missing.length > 0 || noted.length > 0 || template.setupNote ? (
          <div className='flex flex-col gap-2 rounded-[3px] border border-line bg-panel px-3 py-2.5'>
            {missing.length > 0 ? (
              <h4 className='flex items-center gap-2 text-[13px] font-medium'>
                <CircleAlertIcon aria-hidden className='size-4 text-warn' />
                <Trans>Needs setup</Trans>
              </h4>
            ) : null}
            {[...missing, ...noted].map((connector) => (
              <ConnectorHelp key={connector} connector={connector} facts={facts} />
            ))}
            {template.setupNote ? <p className='text-[12.5px] text-fg2'>{translate(template.setupNote)}</p> : null}
          </div>
        ) : null}
        <div className='flex flex-col gap-2 border-y border-line py-3'>
          <p className='flex items-center gap-2 text-[12px] text-muted-foreground'>
            <BotAvatar face={template.face} />
            <Trans>From its chat</Trans>
          </p>
          {template.example.map((message) => (
            <p key={message.id} className='pl-6 text-[13px] text-fg2'>
              {translate(message)}
            </p>
          ))}
        </div>
        <div className='flex flex-col gap-1.5'>
          <h4 className='label'>
            <Trans>What it does first</Trans>
          </h4>
          <p className='text-[13px]'>{translate(template.firstChat)}</p>
        </div>
        <div className='flex flex-col gap-1.5'>
          <h4 className='label'>
            <Trans>Comes with</Trans>
          </h4>
          <ul className='flex flex-col'>
            {template.skills.map((skill) => (
              <TemplateItem key={skill} icon={BookOpenIcon} title={translate(skillLabel(skill))} note={t`Skill`} />
            ))}
            {template.triggers.map((trigger) => (
              <TemplateItem
                key={trigger.name.id}
                icon={trigger.when.type === 'schedule' ? ClockIcon : ActivityIcon}
                title={translate(trigger.name)}
                detail={starterWhenLabel(trigger.when)}
                note={t`Starts off`}
              />
            ))}
            {connectors.map(({ id, isOptional }) => (
              <ConnectorItem key={id} id={id} isOptional={isOptional} facts={facts} />
            ))}
          </ul>
        </div>
      </div>
      <footer className='shrink-0 border-t border-line px-6 py-3'>
        <Button autoFocus={isFocused} className='w-full' onClick={onUse}>
          <Trans>Use template…</Trans>
        </Button>
      </footer>
    </section>
  )
}

type TemplateItemProps = { icon: LucideIcon; title: string; detail?: string; note: ReactNode }

export const TemplateItem = ({ icon: Icon, title, detail, note }: TemplateItemProps) => (
  <li className='flex items-start gap-2.5 border-b border-line py-2 last:border-b-0'>
    <Icon aria-hidden className='mt-0.5 size-4 shrink-0 text-muted-foreground' />
    <span className='flex min-w-0 flex-1 flex-col'>
      <span className='text-[13px]'>{title}</span>
      {detail ? <span className='text-[12px] text-muted-foreground'>{detail}</span> : null}
    </span>
    <span className='mt-0.5 shrink-0 text-[12px] text-muted-foreground'>{note}</span>
  </li>
)

type ConnectorItemProps = { id: Connector; isOptional: boolean; facts: ConnectorFacts }

const ConnectorItem = ({ id, isOptional, facts }: ConnectorItemProps) => {
  const { t } = useLingui()

  const label = CONNECTORS.find((connector) => connector.id === id)?.label ?? id
  const state = connectorState(id, facts)
  return (
    <TemplateItem
      icon={PlugIcon}
      title={label}
      detail={isOptional ? t`Optional` : undefined}
      note={
        state === 'ready' ? (
          <span className='flex items-center gap-1 text-ok'>
            <CheckIcon aria-hidden className='size-3.5' />
            <Trans>Connected</Trans>
          </span>
        ) : state === 'missing' ? (
          <span className={isOptional ? undefined : 'text-warn'}>
            <Trans>Not connected</Trans>
          </span>
        ) : (
          <Trans>Checking…</Trans>
        )
      }
    />
  )
}
