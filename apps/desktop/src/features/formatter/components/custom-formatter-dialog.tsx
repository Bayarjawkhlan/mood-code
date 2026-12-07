import { Trans, useLingui } from '@lingui/react/macro'
import { open } from '@tauri-apps/plugin-dialog'
import { FolderOpenIcon } from 'lucide-react'
import { useState } from 'react'

import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { Field, FieldDescription, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import type { CustomFormatter } from '@/lib/ipc'

import { parseFileTypes, programCommand, updateCustomFormatters } from '../utils'

type CustomFormatterDialogProps = {
  // null adds a new formatter.
  editing: CustomFormatter | null
  open: boolean
  onOpenChange: (open: boolean) => void
}

export const CustomFormatterDialog = ({ editing, open: isOpen, onOpenChange }: CustomFormatterDialogProps) => (
  <Dialog open={isOpen} onOpenChange={onOpenChange}>
    <DialogContent className="gap-5 sm:max-w-xl">
      {isOpen ? <FormatterForm editing={editing} onClose={() => onOpenChange(false)} /> : null}
    </DialogContent>
  </Dialog>
)

type FormatterFormProps = { editing: CustomFormatter | null; onClose: () => void }

const FormatterForm = ({ editing, onClose }: FormatterFormProps) => {
  const { t } = useLingui()
  const [name, setName] = useState(editing?.name ?? '')
  const [fileTypes, setFileTypes] = useState(editing?.fileTypes.join(', ') ?? '')
  const [command, setCommand] = useState(editing?.command ?? '')

  const handleChooseFile = async () => {
    const picked = await open({ multiple: false, directory: false, title: t`Choose a formatter program` })
    if (typeof picked === 'string') setCommand(programCommand(picked))
  }

  const types = parseFileTypes(fileTypes)
  const canSave = name.trim().length > 0 && types.length > 0 && command.trim().length > 0

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault()
    if (!canSave) return
    const saved = { name: name.trim(), fileTypes: types, command: command.trim() }
    updateCustomFormatters((list) =>
      editing
        ? list.map((item) => (item.id === editing.id ? { ...item, ...saved } : item))
        : [...list, { id: crypto.randomUUID(), enabled: true, ...saved }]
    )
    onClose()
  }

  return (
    <form onSubmit={handleSubmit} className="flex flex-col gap-5">
      <DialogHeader>
        <DialogTitle>{editing ? <Trans>Edit formatter</Trans> : <Trans>Add formatter</Trans>}</DialogTitle>
        <DialogDescription>
          <Trans>
            Runs in every project, ahead of the built-in formatter for the same files. A project’s own Prettier or
            Biome still wins.
          </Trans>
        </DialogDescription>
      </DialogHeader>
      <FieldGroup>
        <Field>
          <FieldLabel htmlFor="custom-formatter-name">
            <Trans>Name</Trans>
          </FieldLabel>
          <Input
            id="custom-formatter-name"
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder="Black"
            autoComplete="off"
            spellCheck={false}
            autoFocus
            className="md:text-[13px]"
          />
        </Field>
        <Field>
          <FieldLabel htmlFor="custom-formatter-types">
            <Trans>File types</Trans>
          </FieldLabel>
          <Input
            id="custom-formatter-types"
            value={fileTypes}
            onChange={(event) => setFileTypes(event.target.value)}
            placeholder=".py, .pyi"
            autoComplete="off"
            spellCheck={false}
            className="font-mono md:text-[13px]"
          />
          <FieldDescription className="text-xs">
            <Trans>
              Extensions such as <code>.ts, .tsx</code> or exact file names such as <code>Dockerfile</code>.
            </Trans>
          </FieldDescription>
        </Field>
        <Field>
          <FieldLabel htmlFor="custom-formatter-command">
            <Trans>Command</Trans>
          </FieldLabel>
          <div className="flex items-center gap-2">
            <Input
              id="custom-formatter-command"
              value={command}
              onChange={(event) => setCommand(event.target.value)}
              placeholder="black --quiet --stdin-filename {file} -"
              autoComplete="off"
              spellCheck={false}
              className="font-mono md:text-[13px]"
            />
            <Button type="button" variant="outline" size="sm" onClick={() => void handleChooseFile()}>
              <FolderOpenIcon data-icon="inline-start" />
              <Trans>Choose file…</Trans>
            </Button>
          </div>
          <FieldDescription className="text-xs">
            <Trans>
              Gets the file’s text on stdin and prints the formatted text on stdout. <code>{'{file}'}</code> passes
              the file’s path. Runs in the project folder; stopped after 20 s.
            </Trans>
          </FieldDescription>
        </Field>
      </FieldGroup>
      <DialogFooter>
        <Button type="button" variant="ghost" onClick={onClose}>
          <Trans>Cancel</Trans>
        </Button>
        <Button type="submit" disabled={!canSave}>
          {editing ? <Trans>Save</Trans> : <Trans>Add formatter</Trans>}
        </Button>
      </DialogFooter>
    </form>
  )
}
