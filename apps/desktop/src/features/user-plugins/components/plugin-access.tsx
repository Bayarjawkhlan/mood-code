import { Trans } from '@lingui/react/macro'
import type { ReactNode } from 'react'
import { Badge } from '@/components/ui/badge'
import { useTranslate } from '@/lib/i18n'
import type { PluginCommandLine, PluginContributes, PluginManifest } from '@/lib/ipc'
import { COMMAND_KIND_LABELS, CONTRIBUTION_LABELS, PERMISSION_LABELS } from '../labels'

const NewBadge = () => (
  <Badge variant='outline' className='h-4 shrink-0 px-1.5 text-[11px]'>
    <Trans>New</Trans>
  </Badge>
)

const Section = ({ title, children }: { title: ReactNode; children: ReactNode }) => (
  <section className='flex flex-col gap-1.5'>
    <h3 className='label'>{title}</h3>
    {children}
  </section>
)

const itemName = (item: PluginContributes[keyof PluginContributes][number]) =>
  'title' in item ? item.title : 'text' in item ? item.text : ''

type PluginAccessProps = {
  manifest: PluginManifest
  commands: Array<PluginCommandLine>
  newPermissions?: Array<string>
  newHosts?: Array<string>
}

export const PluginAccess = ({ manifest, commands, newPermissions = [], newHosts = [] }: PluginAccessProps) => {
  const translate = useTranslate()
  const added = CONTRIBUTION_LABELS.flatMap(({ key, label }) => {
    const names = manifest.contributes[key].map(itemName)
    return names.length > 0 ? [{ key, label, names: names.join(', ') }] : []
  })
  return (
    <div className='flex flex-col gap-4 text-[13px]'>
      <Section title={<Trans>Adds</Trans>}>
        {added.length === 0 ? (
          <p className='text-muted-foreground'>
            <Trans>Nothing yet.</Trans>
          </p>
        ) : (
          <dl className='grid grid-cols-[max-content_minmax(0,1fr)] gap-x-4 gap-y-1'>
            {added.map(({ key, label, names }) => (
              <div key={key} className='contents'>
                <dt className='text-muted-foreground'>{translate(label)}</dt>
                <dd className='break-words'>{names}</dd>
              </div>
            ))}
          </dl>
        )}
      </Section>
      {manifest.permissions.length > 0 ? (
        <Section title={<Trans>May</Trans>}>
          <ul className='flex flex-col gap-1'>
            {manifest.permissions.map((permission) => (
              <li key={permission} className='flex items-start gap-2'>
                <span>{translate(PERMISSION_LABELS[permission])}</span>
                {newPermissions.includes(permission) ? <NewBadge /> : null}
              </li>
            ))}
          </ul>
        </Section>
      ) : null}
      {manifest.network.length > 0 ? (
        <Section title={<Trans>May send and receive data from</Trans>}>
          <ul className='flex flex-col gap-1'>
            {manifest.network.map((host) => (
              <li key={host} className='flex items-center gap-2 font-mono text-[12px]'>
                <span className='min-w-0 break-all'>{host}</span>
                {newHosts.includes(host) ? <NewBadge /> : null}
              </li>
            ))}
          </ul>
        </Section>
      ) : null}
      {commands.length > 0 ? (
        <Section title={<Trans>Runs on this Mac, with your rights</Trans>}>
          <ul className='flex flex-col divide-y rounded border'>
            {commands.map((command) => (
              <li key={`${command.kind}/${command.id}`} className='flex flex-col gap-1 px-2.5 py-2'>
                <span className='flex items-center gap-2 text-[12px] text-muted-foreground'>
                  <span className='truncate'>
                    {translate(COMMAND_KIND_LABELS[command.kind])} · {command.title ?? command.id}
                  </span>
                  {command.isNew ? <NewBadge /> : null}
                </span>
                {/* In full and unwrapped by us: a cut-off command line could hide the part that matters. */}
                <code className='font-mono text-[12px] break-all whitespace-pre-wrap select-text'>{command.line}</code>
                {command.allowArgs ? (
                  <span className='text-[12px] text-muted-foreground'>
                    <Trans>The plugin’s tools can add any arguments to it.</Trans>
                  </span>
                ) : null}
              </li>
            ))}
          </ul>
        </Section>
      ) : null}
    </div>
  )
}
