import { Trans, useLingui } from '@lingui/react/macro'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useSettings } from '@/features/settings/store'
import { IconTooltip } from '@/features/shortcuts/components/icon-button'
import { PencilIcon, PlusIcon, Trash2Icon } from 'lucide-react'
import { languageName } from '../languages'
import type { UserSnippet } from '../types'
import { deleteSnippet, exportSnippets, importSnippets } from '../utils'
import { SnippetDialog } from './snippet-dialog'

const SEARCH_FROM = 8

const haystack = ({ name, prefixes, languages, body }: UserSnippet) =>
  [name, ...prefixes, ...languages.map(languageName), body].join('\n').toLowerCase()

export const SnippetsSection = () => {
  const { t } = useLingui()
  const snippets = useSettings((state) => state.snippets)

  const [query, setQuery] = useState('')
  const [dialog, setDialog] = useState<{ editing: UserSnippet | null } | null>(null)

  const needle = query.trim().toLowerCase()
  const shown = snippets.filter((snippet) => haystack(snippet).includes(needle))
  return (
    <div className='flex flex-col gap-4'>
      <div className='flex flex-wrap items-center gap-2'>
        {snippets.length >= SEARCH_FROM ? (
          <Input
            type='search'
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            aria-label={t`Search snippets`}
            placeholder={t`Search snippets`}
            className='h-7 w-48 md:text-[13px]'
          />
        ) : null}
        <div className='ml-auto flex flex-wrap justify-end gap-2'>
          <Button variant='ghost' size='sm' onClick={() => void importSnippets()}>
            <Trans>Import…</Trans>
          </Button>
          <Button variant='ghost' size='sm' disabled={snippets.length === 0} onClick={() => void exportSnippets()}>
            <Trans>Export…</Trans>
          </Button>
          <Button variant='outline' size='sm' onClick={() => setDialog({ editing: null })}>
            <PlusIcon data-icon='inline-start' />
            <Trans>Add snippet</Trans>
          </Button>
        </div>
      </div>
      {shown.length === 0 ? (
        <p className='rounded-sm border border-dashed border-line px-4 py-6 text-center text-xs text-pretty text-muted-foreground'>
          {snippets.length === 0 ? (
            <Trans>
              No snippets yet. Add one for text you type often, or import the ones you have in VS Code as a
              .code-snippets or .json file.
            </Trans>
          ) : (
            <Trans>No snippets found.</Trans>
          )}
        </p>
      ) : (
        <ul className='divide-y divide-line rounded-sm border border-line'>
          {shown.map((snippet) => (
            <SnippetRow key={snippet.id} snippet={snippet} onEdit={() => setDialog({ editing: snippet })} />
          ))}
        </ul>
      )}
      <SnippetDialog
        editing={dialog?.editing ?? null}
        open={dialog !== null}
        onOpenChange={(isOpen) => {
          if (!isOpen) setDialog(null)
        }}
      />
    </div>
  )
}

const SnippetRow = ({ snippet, onEdit }: { snippet: UserSnippet; onEdit: () => void }) => {
  const { t } = useLingui()
  const { name, prefixes, languages, body } = snippet
  return (
    <li className='flex items-center gap-2 py-2.5 pr-2 pl-4'>
      <div className='flex min-w-0 flex-1 flex-col gap-0.5'>
        <div className='flex min-w-0 items-baseline gap-2 text-[13px] leading-5'>
          <code className='shrink-0 font-mono text-[12.5px] text-foreground'>{prefixes.join(', ')}</code>
          {name === prefixes[0] ? null : <span className='truncate text-foreground'>{name}</span>}
          <span className='ml-auto shrink-0 truncate pl-2 text-xs text-muted-foreground'>
            {languages.length === 0 ? <Trans>All languages</Trans> : languages.map(languageName).join(', ')}
          </span>
        </div>
        <code className='truncate font-mono text-xs text-muted-foreground' title={body}>
          {body.replace(/\s+/g, ' ')}
        </code>
      </div>
      <IconTooltip label={t`Edit`}>
        <Button
          variant='ghost'
          size='icon-sm'
          aria-label={t`Edit ${name}`}
          onClick={onEdit}
          className='text-muted-foreground hover:text-foreground'
        >
          <PencilIcon />
        </Button>
      </IconTooltip>
      <IconTooltip label={t`Delete`}>
        <Button
          variant='ghost'
          size='icon-sm'
          aria-label={t`Delete ${name}`}
          onClick={() => deleteSnippet(snippet)}
          className='text-muted-foreground hover:text-destructive'
        >
          <Trash2Icon />
        </Button>
      </IconTooltip>
    </li>
  )
}
