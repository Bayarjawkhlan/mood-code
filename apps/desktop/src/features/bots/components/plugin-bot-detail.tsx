import { Trans, useLingui } from '@lingui/react/macro'
import { Button } from '@/components/ui/button'
import { useDateFormat } from '@/lib/dates'
import { ActivityIcon, BookOpenIcon, ClockIcon } from 'lucide-react'
import { pluginBotFace } from '../plugin-templates'
import type { PluginBotTemplate } from '../plugin-templates'
import { starterWhenLabel } from '../starter-labels'
import { BotAvatar } from './bot-avatar'
import { TemplateItem } from './template-detail'

type PluginBotDetailProps = { bot: PluginBotTemplate; isFocused: boolean; onReview: () => void }

export const PluginBotDetail = ({ bot, isFocused, onReview }: PluginBotDetailProps) => {
  const { t } = useLingui()
  useDateFormat()

  const { template, pluginName, loaded } = bot
  const title = template.title
  const found = loaded && 'found' in loaded ? loaded.found.package : null
  const error = loaded && 'error' in loaded ? loaded.error : null
  return (
    <section aria-label={t`About ${title}`} className='flex min-h-0 flex-1 flex-col'>
      <div className='flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto px-6 py-5'>
        <header className='flex items-center gap-4'>
          <BotAvatar face={pluginBotFace(bot)} size='2xl' />
          <div className='flex min-w-0 flex-col gap-1'>
            <h3 className='text-lg leading-6 font-medium wrap-anywhere'>{title}</h3>
            <p className='text-[12.5px] wrap-anywhere text-muted-foreground'>
              <Trans>From the plugin {pluginName}</Trans>
            </p>
          </div>
        </header>
        <p className='text-[13.5px] wrap-anywhere'>{template.description}</p>
        {error === null ? null : (
          <p role='alert' className='text-[12.5px] wrap-anywhere text-bad'>
            {error}
          </p>
        )}
        {found && found.skills.length + found.triggers.length > 0 ? (
          <div className='flex flex-col gap-1.5'>
            <h4 className='label'>
              <Trans>Comes with</Trans>
            </h4>
            <ul className='flex flex-col'>
              {found.skills.map((skill) => (
                <TemplateItem key={skill.name} icon={BookOpenIcon} title={skill.name} note={t`Skill`} />
              ))}
              {found.triggers.map((trigger, index) => (
                <TemplateItem
                  key={index}
                  icon={trigger.when.type === 'schedule' ? ClockIcon : ActivityIcon}
                  title={trigger.name}
                  detail={starterWhenLabel(trigger.when)}
                  note={t`Starts off`}
                />
              ))}
            </ul>
          </div>
        ) : null}
        <p className='text-[12.5px] text-muted-foreground'>
          <Trans>The plugin’s author wrote this bot. You read all of its texts before it is made.</Trans>
        </p>
      </div>
      <footer className='shrink-0 border-t border-line px-6 py-3'>
        <Button autoFocus={isFocused} disabled={found === null} className='w-full' onClick={onReview}>
          <Trans>Review bot…</Trans>
        </Button>
      </footer>
    </section>
  )
}
