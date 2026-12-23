import { Plural, Trans } from '@lingui/react/macro'
import { Fragment, useEffect, useRef } from 'react'
import type { ReactNode } from 'react'
import { Badge } from '@/components/ui/badge'
import { useTranslate } from '@/lib/i18n'
import type { PluginCommandLine, PluginContributes, PluginManifest } from '@/lib/ipc'
import { accessSections, capNames, commandNote, newFirst } from '../access'
import type { AccessSection } from '../access'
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
  changedFiles?: number
  // Called once the end of what the plugin may do has been on screen.
  onAccessSeen?: () => void
}

const Commands = ({ commands }: { commands: Array<PluginCommandLine> }) => {
  const translate = useTranslate()
  return (
    <Section title={<Trans>Runs on this Mac, with your rights</Trans>}>
      <ul className='flex flex-col divide-y rounded border'>
        {newFirst(commands, (command) => command.isNew).map((command) => {
          const note = commandNote(command)
          return (
            <li key={`${command.kind}/${command.id}`} className='flex flex-col gap-1 px-2.5 py-2'>
              <span className='flex items-center gap-2 text-[12px] text-muted-foreground'>
                <span className='truncate'>
                  {translate(COMMAND_KIND_LABELS[command.kind])} · {command.title ?? command.id}
                </span>
                {command.isNew ? <NewBadge /> : null}
              </span>
              {/* In full and unwrapped by us: a cut-off command line could hide the part that matters. */}
              <code className='font-mono text-[12px] break-all whitespace-pre-wrap select-text'>{command.line}</code>
              {note ? <span className='text-[12px]'>{translate(note)}</span> : null}
              {command.runsAnyCode ? (
                <span className='text-[12px] font-medium text-warn'>
                  <Trans>This lets the plugin run any code on this Mac.</Trans>
                </span>
              ) : null}
            </li>
          )
        })}
      </ul>
    </Section>
  )
}

const Added = ({ manifest }: { manifest: PluginManifest }) => {
  const translate = useTranslate()
  const added = CONTRIBUTION_LABELS.flatMap(({ key, label }) => {
    const { shown, more } = capNames(manifest.contributes[key].map(itemName))
    return shown.length > 0 ? [{ key, label, names: shown.join(', '), more }] : []
  })
  return (
    <Section title={<Trans>Adds</Trans>}>
      {added.length === 0 ? (
        <p className='text-muted-foreground'>
          <Trans>Nothing yet.</Trans>
        </p>
      ) : (
        <dl className='grid grid-cols-[max-content_minmax(0,1fr)] gap-x-4 gap-y-1'>
          {added.map(({ key, label, names, more }) => (
            <div key={key} className='contents'>
              <dt className='text-muted-foreground'>{translate(label)}</dt>
              <dd className='break-words'>
                {names}{' '}
                {more > 0 ? (
                  <span className='text-muted-foreground'>
                    <Trans>and {more} more</Trans>
                  </span>
                ) : null}
              </dd>
            </div>
          ))}
        </dl>
      )}
    </Section>
  )
}

export const PluginAccess = ({
  manifest,
  commands,
  newPermissions = [],
  newHosts = [],
  changedFiles,
  onAccessSeen
}: PluginAccessProps) => {
  const translate = useTranslate()
  const endRef = useRef<HTMLDivElement>(null)
  const onSeenRef = useRef(onAccessSeen)
  useEffect(() => {
    onSeenRef.current = onAccessSeen
  })
  useEffect(() => {
    const end = endRef.current
    if (!end) return
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) onSeenRef.current?.()
    })
    observer.observe(end)
    return () => observer.disconnect()
  }, [])

  const sections: Record<AccessSection, ReactNode> = {
    commands: <Commands commands={commands} />,
    permissions: (
      <Section title={<Trans>May</Trans>}>
        <ul className='flex flex-col gap-1'>
          {newFirst(manifest.permissions, (item) => newPermissions.includes(item)).map((permission) => (
            <li key={permission} className='flex items-start gap-2'>
              <span>{translate(PERMISSION_LABELS[permission])}</span>
              {newPermissions.includes(permission) ? <NewBadge /> : null}
            </li>
          ))}
        </ul>
      </Section>
    ),
    hosts: (
      <Section title={<Trans>May send and receive data from</Trans>}>
        <ul className='flex flex-col gap-1'>
          {newFirst(manifest.network, (item) => newHosts.includes(item)).map((host) => (
            <li key={host} className='flex items-center gap-2 font-mono text-[12px]'>
              <span className='min-w-0 break-all'>{host}</span>
              {newHosts.includes(host) ? <NewBadge /> : null}
            </li>
          ))}
        </ul>
      </Section>
    )
  }

  return (
    <div className='flex flex-col gap-4 text-[13px]'>
      <div className='flex flex-col gap-4'>
        {accessSections(manifest, commands).map((id) => (
          <Fragment key={id}>{sections[id]}</Fragment>
        ))}
        <div ref={endRef} aria-hidden className='-mt-4 h-px' />
      </div>
      {changedFiles === undefined ? null : (
        <p>
          <Plural
            value={changedFiles}
            _0='No file has changed.'
            one='# file has changed.'
            other='# files have changed.'
          />
        </p>
      )}
      <Added manifest={manifest} />
    </div>
  )
}
