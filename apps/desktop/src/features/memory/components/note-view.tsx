import { Trans, useLingui } from '@lingui/react/macro'
import { useMemo } from 'react'
import type { ComponentProps, KeyboardEvent } from 'react'
import Markdown, { defaultUrlTransform } from 'react-markdown'
import type { Components, ExtraProps } from 'react-markdown'
import remarkBreaks from 'remark-breaks'
import remarkGfm from 'remark-gfm'
import { MarkdownLink } from '@/components/markdown-link'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { IconTooltip } from '@/features/shortcuts/components/icon-button'
import { MarkdownPre } from '@/features/threads/components/chat-items'
import { ProjectAvatar } from '@/features/workspace/components/project-avatar'
import { useTranslate } from '@/lib/i18n'
import type { MemoryNote } from '@/lib/ipc'
import { Maximize2Icon, Minimize2Icon, PencilIcon, UserPenIcon, XIcon } from 'lucide-react'
import { PROPERTY_LABELS } from '../constants'
import { useMemory } from '../store'
import { MEMORY_LINK, isNotePath, remarkWikiLinks, soulFolder } from '../tree'
import type { FolderOption, VaultView } from '../types'
import { editMemoryNote, focusGraph, folderName, followLink } from '../utils'
import { NoteLinks } from './note-links'
import { NoteMenuButton } from './note-menu'

const REMARK_PLUGINS = [remarkGfm, remarkBreaks]

const NoteLink = ({ href, children, node, ...props }: ComponentProps<'a'> & ExtraProps) => {
  const isWiki = href?.startsWith(MEMORY_LINK) ?? false
  if (href && (isWiki || isNotePath(href))) {
    const target = decodeURIComponent(isWiki ? href.slice(MEMORY_LINK.length) : href)
    return (
      <a
        {...props}
        href={href}
        onClick={(event) => {
          event.preventDefault()
          const from = useMemory.getState().selectedPath
          if (from !== null) void followLink(from, target, isWiki)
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

type NoteViewProps = {
  note: MemoryNote
  vault: VaultView
  folders: ReadonlyArray<FolderOption>
  isBesideGraph: boolean
  isFromGraph: boolean
}

export const NoteView = ({ note, vault, folders, isBesideGraph, isFromGraph }: NoteViewProps) => {
  const translate = useTranslate()
  const { t } = useLingui()

  const plugins = useMemo(() => {
    const titles = new Map(vault.graph.notes.map((other) => [other.path, other.title]))
    return [...REMARK_PLUGINS, () => remarkWikiLinks((path) => titles.get(path))]
  }, [vault.graph])

  const { closeNote, setFullPage } = useMemory.getState()

  // An open menu or picker sits outside this element, and its own Escape must not reach the note.
  const handleKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key !== 'Escape' || !isFromGraph || !event.currentTarget.contains(event.target as Node)) return
    event.preventDefault()
    if (isBesideGraph) {
      focusGraph()
      closeNote()
      return
    }
    setFullPage(false)
    requestAnimationFrame(focusGraph)
  }

  const project = vault.projects[note.scope] ?? null
  return (
    <section
      aria-label={note.title}
      tabIndex={isFromGraph ? -1 : undefined}
      onKeyDown={handleKeyDown}
      className='flex h-full min-h-0 flex-col outline-none'
    >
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
        {isFromGraph ? (
          <>
            <IconTooltip label={isBesideGraph ? t`Open full page` : t`Show beside the graph`}>
              <button
                type='button'
                aria-label={isBesideGraph ? t`Open full page` : t`Show beside the graph`}
                onClick={() => setFullPage(isBesideGraph)}
                className='icon-action'
              >
                {isBesideGraph ? <Maximize2Icon /> : <Minimize2Icon />}
              </button>
            </IconTooltip>
            <IconTooltip label={t`Close`}>
              <button type='button' aria-label={t`Close`} onClick={closeNote} className='icon-action'>
                <XIcon />
              </button>
            </IconTooltip>
          </>
        ) : null}
      </header>
      <div className='min-h-0 flex-1 overflow-y-auto'>
        <article className='mx-auto flex max-w-3xl flex-col gap-4 px-8 py-6'>
          <div className='flex flex-col gap-1'>
            <h1 className='text-xl font-semibold break-words select-text'>{note.title}</h1>
            {note.label !== note.title ? (
              <p className='text-[13px] text-muted-foreground select-text'>{note.label}</p>
            ) : null}
            {soulFolder(note.path) !== null ? (
              <p className='mt-1 text-[13px] text-muted-foreground'>
                <Trans>Agents keep these parts up to date. “From you” is yours: no agent changes it.</Trans>
              </p>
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
              <Markdown remarkPlugins={plugins} components={COMPONENTS} urlTransform={urlTransform}>
                {note.body}
              </Markdown>
            </div>
          ) : null}
          <NoteLinks path={note.path} vault={vault} showsGraph={!isBesideGraph} />
        </article>
      </div>
    </section>
  )
}
