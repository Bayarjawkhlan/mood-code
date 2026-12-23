import type { MessageDescriptor } from '@lingui/core'
import { Trans, useLingui } from '@lingui/react/macro'
import type { ReactNode } from 'react'
import { CodeBlock, CodeBlockContent, CodeBlockCopyButton } from '@/components/ui/code-block'
import {
  CHECKLIST,
  CONTRIBUTIONS,
  EXAMPLE_FILES,
  HOST_CALLS,
  ICON_NAMES,
  LIMITS,
  MANIFEST_FIELDS,
  PERMISSIONS,
  STEPS
} from '../reference'
import type { FieldDoc } from '../reference'

const CODE = 'rounded-[3px] bg-muted px-1 py-px font-mono text-[0.92em] text-foreground'

const Rich = ({ text }: { text: string }) =>
  text.split('`').map((part, index) =>
    index % 2 === 1 ? (
      <code key={index} className={CODE}>
        {part}
      </code>
    ) : (
      part
    )
  )

const Section = ({ title, children }: { title: ReactNode; children: ReactNode }) => (
  <section className='flex flex-col gap-3'>
    <h2 className='text-sm font-semibold text-foreground'>{title}</h2>
    {children}
  </section>
)

const Code = ({ text }: { text: string }) => (
  <CodeBlock size='sm'>
    <CodeBlockCopyButton value={text} className='absolute top-1.5 right-1.5' />
    <CodeBlockContent>
      <pre className='pr-8 font-mono text-xs whitespace-pre'>{text}</pre>
    </CodeBlockContent>
  </CodeBlock>
)

const Bullets = ({ items }: { items: ReadonlyArray<MessageDescriptor> }) => {
  const { t } = useLingui()
  return (
    <ul className='flex list-disc flex-col gap-1.5 pl-4 text-[13px] leading-5 text-muted-foreground'>
      {items.map((item) => (
        <li key={item.id}>
          <Rich text={t(item)} />
        </li>
      ))}
    </ul>
  )
}

const Fields = ({ fields }: { fields: ReadonlyArray<FieldDoc> }) => {
  const { t } = useLingui()
  return (
    <dl className='flex flex-col border-t border-line'>
      {fields.map(({ name, type, isRequired, about }) => (
        <div key={name} className='grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)] gap-4 border-b border-line py-2'>
          <dt className='flex min-w-0 flex-col gap-0.5 font-mono text-xs break-words'>
            <span className='text-foreground'>{name}</span>
            <span className='text-[11px] text-muted-foreground'>
              {type}
              {isRequired ? (
                <>
                  {' · '}
                  <Trans>required</Trans>
                </>
              ) : null}
            </span>
          </dt>
          <dd className='text-[13px] leading-5 text-muted-foreground'>
            <Rich text={t(about)} />
          </dd>
        </div>
      ))}
    </dl>
  )
}

export const PluginReference = () => {
  const { t } = useLingui()
  return (
    <>
      <Section title={<Trans>How a plugin works</Trans>}>
        <ol className='flex list-decimal flex-col gap-1.5 pl-4 text-[13px] leading-5 text-muted-foreground'>
          {STEPS.map((step) => (
            <li key={step.id}>
              <Rich text={t(step)} />
            </li>
          ))}
        </ol>
      </Section>
      <Section title={<Trans>The manifest, mood-plugin.json</Trans>}>
        <Fields fields={MANIFEST_FIELDS} />
      </Section>
      <Section title={<Trans>What a plugin can add</Trans>}>
        <p className='text-[13px] leading-5 text-muted-foreground'>
          <Rich text={t`Each is a list in \`contributes\`. Each example is a list with one item.`} />
        </p>
        {CONTRIBUTIONS.map(({ key, title, about, fields, example, notes }) => (
          <div key={key} className='flex flex-col gap-2.5 pt-3'>
            <h3 className='flex items-baseline gap-2 text-[13px] font-medium text-foreground'>
              {t(title)}
              <span className='font-mono text-[11px] font-normal text-muted-foreground'>{key}</span>
            </h3>
            <p className='text-[13px] leading-5 text-muted-foreground'>
              <Rich text={t(about)} />
            </p>
            <Code text={`"${key}": [\n  ${example}\n]`} />
            <Fields fields={fields} />
            {notes ? <Bullets items={notes} /> : null}
          </div>
        ))}
        <p className='pt-3 text-[13px] leading-5 text-muted-foreground'>
          <Trans>Icon names for tools:</Trans> <span className='font-mono text-xs'>{ICON_NAMES.join(', ')}</span>
        </p>
      </Section>
      <Section title={<Trans>Permissions</Trans>}>
        <dl className='flex flex-col border-t border-line'>
          {PERMISSIONS.map(({ name, about }) => (
            <div key={name} className='grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)] gap-4 border-b border-line py-2'>
              <dt className='font-mono text-xs text-foreground'>{name}</dt>
              <dd className='text-[13px] leading-5 text-muted-foreground'>{t(about)}</dd>
            </div>
          ))}
        </dl>
      </Section>
      <Section title={<Trans>What a tool can call</Trans>}>
        <dl className='flex flex-col border-t border-line'>
          {HOST_CALLS.map(({ signature, permission, about }) => (
            <div key={signature} className='flex flex-col gap-1 border-b border-line py-2.5'>
              <dt className='font-mono text-xs leading-5 break-words text-foreground'>{signature}</dt>
              <dd className='text-[13px] leading-5 text-muted-foreground'>
                <Rich text={t(about)} />{' '}
                {permission === null ? (
                  <Trans>No permission needed.</Trans>
                ) : (
                  <Trans>
                    Needs <code className={CODE}>{permission}</code>.
                  </Trans>
                )}
              </dd>
            </div>
          ))}
        </dl>
      </Section>
      <Section title={<Trans>Rules and limits</Trans>}>
        <Bullets items={LIMITS} />
      </Section>
      <Section title={<Trans>A full example</Trans>}>
        {EXAMPLE_FILES.map(({ path, text }) => (
          <div key={path} className='flex flex-col gap-1.5'>
            <h3 className='font-mono text-xs text-muted-foreground'>{path}</h3>
            <Code text={text.trimEnd()} />
          </div>
        ))}
      </Section>
      <Section title={<Trans>Before you share it</Trans>}>
        <Bullets items={CHECKLIST} />
      </Section>
    </>
  )
}
