import { Trans, useLingui } from '@lingui/react/macro'
import type { ComponentProps } from 'react'
import Markdown, { defaultUrlTransform } from 'react-markdown'
import type { Components, ExtraProps } from 'react-markdown'
import remarkBreaks from 'remark-breaks'
import remarkGfm from 'remark-gfm'
import { MarkdownLink } from '@/components/markdown-link'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { MarkdownPre } from '@/features/threads/components/chat-items'
import { ProjectAvatar } from '@/features/workspace/components/project-avatar'
import { useTranslate } from '@/lib/i18n'
import type { MemoryNote } from '@/lib/ipc'
import { PencilIcon, UserPenIcon } from 'lucide-react'
import { PROPERTY_LABELS } from '../constants'
import { MEMORY_LINK, linkWikiLinks } from '../tree'
import type { FolderOption, VaultView } from '../types'
import { editMemoryNote, folderName, openMemoryLink } from '../utils'
import { NoteMenuButton } from './note-menu'

const REMARK_PLUGINS = [remarkGfm, remarkBreaks]

const NoteLink = ({ href, children, node, ...props }: ComponentProps<'a'> & ExtraProps) => {
  if (href?.startsWith(MEMORY_LINK)) {
    const target = href.slice(MEMORY_LINK.length)
    return (
      <a
        {...props}
        href={href}
        onClick={(event) => {
          event.preventDefault()
          openMemoryLink(target)
        }}
        className='text-primary underline-offset-2 hover:underline'
      >
        {children}
      </a>
    )
  }
  return (
    <MarkdownLink href={href} node={node} {...props}>
      {children}
    </MarkdownLink>
  )
}

// Remote images are blocked by the CSP, so an image shows as its link.
const COMPONENTS: Components = {
  a: NoteLink,
  pre: MarkdownPre,
  img: ({ src, alt }) => <MarkdownLink href={typeof src === 'string' ? src : undefined}>{alt ?? src}</MarkdownLink>
}

// react-markdown drops links with schemes it does not know, which would strip `memory:` links.
const urlTransform = (url: string) => (url.startsWith(MEMORY_LINK) ? url : defaultUrlTransform(url))

type NoteViewProps = { note: MemoryNote; vault: VaultView; folders: ReadonlyArray<FolderOption> }

export const NoteView = ({ note, vault, folders }: NoteViewProps) => {
  const translate = useTranslate()
  const { t } = useLingui()

  const project = vault.projects[note.scope] ?? null
  return (
    <div className='flex h-full min-h-0 flex-col'>
      <header className='flex min-h-14 shrink-0 items-center gap-2 border-b border-line px-6'>
        <span className='flex min-w-0 flex-1 items-center gap-1.5 font-mono text-xs text-muted-foreground'>
          {project ? <ProjectAvatar project={project} size='xs' /> : null}
          <span className='truncate'>{folderName(note.scope, vault)}</span>
        </span>
        <Button variant='secondary' size='sm' onClick={() => editMemoryNote(note.path)}>
          <PencilIcon data-icon='inline-start' />
          <Trans>Edit</Trans>
        </Button>
        <NoteMenuButton note={note} folders={folders} />
      </header>
      <div className='min-h-0 flex-1 overflow-y-auto'>
        <article className='mx-auto flex max-w-3xl flex-col gap-4 px-8 py-6'>
          <div className='flex flex-col gap-1'>
            <h1 className='text-xl font-semibold break-words select-text'>{note.title}</h1>
            {note.label !== note.title ? (
              <p className='text-[13px] text-muted-foreground select-text'>{note.label}</p>
            ) : null}
            {note.byUser ? (
              <Badge variant='secondary' className='mt-1 w-fit'>
                <UserPenIcon data-icon='inline-start' />
                <Trans>Written by you</Trans>
              </Badge>
            ) : null}
          </div>
          {note.properties.length > 0 ? (
            <section aria-label={t`Properties`} className='flex flex-col gap-1.5'>
              <h2 className='label'>
                <Trans>Properties</Trans>
              </h2>
              <dl className='grid grid-cols-[8rem_1fr] gap-x-3 gap-y-1 text-[13px]'>
                {note.properties.map((property) => {
                  const label = PROPERTY_LABELS[property.key]
                  const value =
                    property.key === 'project'
                      ? (vault.projects[property.value]?.name ?? property.value)
                      : property.value
                  return (
                    <div key={property.key} className='contents'>
                      <dt className='truncate text-muted-foreground'>{label ? translate(label) : property.key}</dt>
                      <dd className='truncate select-text'>{value}</dd>
                    </div>
                  )
                })}
              </dl>
            </section>
          ) : null}
          {note.body ? (
            <div className='markdown border-t border-line pt-4 text-sm leading-relaxed break-words select-text'>
              <Markdown remarkPlugins={REMARK_PLUGINS} components={COMPONENTS} urlTransform={urlTransform}>
                {linkWikiLinks(note.body)}
              </Markdown>
            </div>
          ) : null}
        </article>
      </div>
    </div>
  )
}
