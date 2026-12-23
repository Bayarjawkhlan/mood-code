import { indentUnit } from '@codemirror/language'
import { EditorState } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import { Trans, useLingui } from '@lingui/react/macro'
import { useState } from 'react'
import type { FormEvent } from 'react'
import { BodyEditor } from '@/components/body-editor'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { KNOWN_LANGUAGES, languageName } from '../languages'
import type { UserSnippet } from '../types'
import { saveSnippet, whyNotSaved } from '../utils'
import { LanguagePicker } from './language-picker'

type SnippetDialogProps = {
  editing: UserSnippet | null
  open: boolean
  onOpenChange: (open: boolean) => void
}

export const SnippetDialog = ({ editing, open, onOpenChange }: SnippetDialogProps) => (
  <Dialog open={open} onOpenChange={onOpenChange}>
    <DialogContent
      className='gap-5 sm:max-w-xl'
      // The dialog takes Escape before the editor sees it, so the editor's own way out by Tab is started here.
      onEscapeKeyDown={(event) => {
        const view = event.target instanceof HTMLElement ? EditorView.findFromDOM(event.target) : null
        if (!view) return
        event.preventDefault()
        view.setTabFocusMode(2000)
      }}
    >
      {open ? <SnippetForm editing={editing} onClose={() => onOpenChange(false)} /> : null}
    </DialogContent>
  </Dialog>
)

// A tab in a snippet becomes one step of the file it goes into.
const tabs = [indentUnit.of('\t'), EditorState.tabSize.of(2)]

const EXAMPLES = {
  stop: '$1',
  placeholder: '${1:name}',
  choices: '${1|a,b|}',
  end: '$0',
  variable: '$TM_FILENAME'
}

const prefixesIn = (text: string) =>
  text
    .split(',')
    .map((prefix) => prefix.trim())
    .filter(Boolean)

const SnippetForm = ({ editing, onClose }: { editing: UserSnippet | null; onClose: () => void }) => {
  const { t } = useLingui()
  const [prefix, setPrefix] = useState(editing?.prefixes.join(', ') ?? '')
  const [name, setName] = useState(editing?.name ?? '')
  const [languages, setLanguages] = useState(editing?.languages ?? [])
  const [body, setBody] = useState(editing?.body ?? '')

  const prefixes = prefixesIn(prefix)
  const problem = whyNotSaved({ id: editing?.id ?? null, body })
  const canSave = prefixes.length > 0 && body.trim() !== '' && problem === null

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault()
    if (!canSave) return
    saveSnippet({
      id: editing?.id ?? crypto.randomUUID(),
      name: name.trim() || (prefixes[0] ?? ''),
      prefixes,
      body,
      description: editing?.description ?? '',
      languages
    })
    onClose()
  }

  const [first] = languages
  const { stop, placeholder, choices, end, variable } = EXAMPLES
  return (
    <form onSubmit={handleSubmit} className='flex min-w-0 flex-col gap-5'>
      <DialogHeader>
        <DialogTitle>{editing ? <Trans>Edit snippet</Trans> : <Trans>Add snippet</Trans>}</DialogTitle>
        <DialogDescription>
          <Trans>Type its prefix in a file and choose it in the list of completions.</Trans>
        </DialogDescription>
      </DialogHeader>
      <FieldGroup>
        <div className='grid gap-5 sm:grid-cols-2'>
          <Field>
            <FieldLabel htmlFor='snippet-prefix'>
              <Trans>Prefix</Trans>
            </FieldLabel>
            <Input
              id='snippet-prefix'
              value={prefix}
              onChange={(event) => setPrefix(event.target.value)}
              placeholder='log, cl'
              autoComplete='off'
              autoCapitalize='off'
              autoCorrect='off'
              spellCheck={false}
              autoFocus
              className='font-mono md:text-[13px]'
            />
          </Field>
          <Field>
            <FieldLabel htmlFor='snippet-languages'>
              <Trans>Languages</Trans>
            </FieldLabel>
            <LanguagePicker id='snippet-languages' languages={languages} onChange={setLanguages} />
          </Field>
        </div>
        <Field>
          <FieldLabel htmlFor='snippet-name'>
            <Trans>Name</Trans>
          </FieldLabel>
          <Input
            id='snippet-name'
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder={prefixes[0] ?? t`Print to the console`}
            autoComplete='off'
            className='md:text-[13px]'
          />
        </Field>
        <Field>
          <FieldLabel>
            <Trans>Text</Trans>
          </FieldLabel>
          <div className='flex h-44 min-w-0 overflow-hidden rounded-sm border border-input focus-within:border-ring'>
            <BodyEditor
              initial={body}
              label={t`Text of the snippet`}
              language={first !== undefined && KNOWN_LANGUAGES.has(first) ? languageName(first) : null}
              onChange={setBody}
              extension={tabs}
            />
          </div>
          {problem === null ? null : <FieldError className='text-xs'>{problem}</FieldError>}
          <FieldDescription className='text-xs'>
            <Trans>
              As in VS Code: <code>{stop}</code> is a place Tab goes to, <code>{placeholder}</code> one with a text,{' '}
              <code>{choices}</code> one with a choice, <code>{end}</code> the last. <code>{variable}</code> is the name
              of the file. Escape, then Tab leaves this field.
            </Trans>
          </FieldDescription>
        </Field>
      </FieldGroup>
      <DialogFooter>
        <Button type='button' variant='ghost' onClick={onClose}>
          <Trans>Cancel</Trans>
        </Button>
        <Button type='submit' disabled={!canSave}>
          {editing ? <Trans>Save</Trans> : <Trans>Add snippet</Trans>}
        </Button>
      </DialogFooter>
    </form>
  )
}
