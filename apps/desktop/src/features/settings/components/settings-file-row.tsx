import { t } from '@lingui/core/macro'
import { Plural, Trans, useLingui } from '@lingui/react/macro'
import { open, save } from '@tauri-apps/plugin-dialog'
import { useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { PLAIN_FORMAT, textOf } from '@/features/files/text'
import { ipc } from '@/lib/ipc'
import { groupsOf } from '../changed'
import { applyWithUndo } from '../reset'
import { readSettingsFile, settingsFileText } from '../settings-file'
import type { SettingsFile } from '../settings-file'
import { useSettings } from '../store'
import { SettingsRowFrame } from './settings-card'
import { SettingsDiff } from './settings-diff'

const FILE_NAME = 'mood-code-settings.json'

const reasonOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

type ReadFile = Extract<SettingsFile, { kind: 'read' }>

const exportSettings = async () => {
  try {
    const path = await save({ defaultPath: FILE_NAME, title: t`Export settings` })
    if (path === null) return
    await ipc.writeFile(path, settingsFileText(useSettings.getState()), PLAIN_FORMAT, { type: 'any' })
    toast.success(t`Settings exported`)
  } catch (error) {
    toast.error(t`Could not export the settings`, { description: reasonOf(error) })
  }
}

const pickSettings = async (): Promise<ReadFile | null> => {
  try {
    const path = await open({
      multiple: false,
      title: t`Import settings`,
      filters: [{ name: t`Mood Code settings`, extensions: ['json'] }]
    })
    if (typeof path !== 'string') return null
    const file = readSettingsFile(textOf(await ipc.readFile(path)).text, useSettings.getState())
    if (file.kind === 'read') return file
    toast.error(
      file.kind === 'newer'
        ? t`This file is from a newer version of Mood Code. Update Mood Code, then import it.`
        : t`This is not a Mood Code settings file`
    )
  } catch (error) {
    toast.error(t`Could not read the file`, { description: reasonOf(error) })
  }
  return null
}

export const SettingsFileRow = () => {
  const { t } = useLingui()
  const [file, setFile] = useState<ReadFile | null>(null)

  const handleImport = async () => setFile(await pickSettings())

  return (
    <>
      <SettingsRowFrame
        id='settings-file'
        title={t`Settings file`}
        stacked
        description={t`A readable file with the settings you changed, for another computer. Accounts, folders, device names, your dictation dictionary, your commit message style and your branch prefix are left out.`}
      >
        <div id='settings-file' role='group' aria-labelledby='settings-file-label' className='flex gap-2'>
          <Button
            variant='secondary'
            size='sm'
            aria-describedby='settings-file-description'
            onClick={() => void exportSettings()}
          >
            <Trans>Export settings…</Trans>
          </Button>
          <Button
            variant='secondary'
            size='sm'
            aria-describedby='settings-file-description'
            onClick={() => void handleImport()}
          >
            <Trans>Import settings…</Trans>
          </Button>
        </div>
      </SettingsRowFrame>
      <Dialog open={file !== null} onOpenChange={(isOpen) => !isOpen && setFile(null)}>
        {file ? <ImportContent file={file} onClose={() => setFile(null)} /> : null}
      </Dialog>
    </>
  )
}

const ImportContent = ({ file, onClose }: { file: ReadFile; onClose: () => void }) => {
  const { t } = useLingui()
  const [current] = useState(() => useSettings.getState())

  const handleImport = () => {
    applyWithUndo(file.changes, t`Settings imported`)
    onClose()
  }

  const skipped = file.skipped.join(', ')
  return (
    <DialogContent className='sm:max-w-xl'>
      <DialogHeader>
        <DialogTitle>
          <Trans>Import settings</Trans>
        </DialogTitle>
        <DialogDescription>
          {file.fields.length === 0 ? (
            <Trans>Nothing would change: you already use the settings in this file.</Trans>
          ) : (
            <Plural
              value={file.fields.length}
              one='# setting changes. The ones this file does not name stay as they are.'
              other='# settings change. The ones this file does not name stay as they are.'
            />
          )}
        </DialogDescription>
      </DialogHeader>
      {file.fields.length === 0 ? null : (
        <SettingsDiff groups={groupsOf(file.fields)} from={current} to={{ ...current, ...file.changes }} />
      )}
      {skipped ? (
        <p className='text-[12.5px] break-words text-muted-foreground'>
          <Trans>Left out, because this version cannot read them or they belong to one computer: {skipped}</Trans>
        </p>
      ) : null}
      <DialogFooter>
        <DialogClose asChild>
          <Button variant='ghost'>{file.fields.length === 0 ? <Trans>Close</Trans> : <Trans>Cancel</Trans>}</Button>
        </DialogClose>
        {file.fields.length === 0 ? null : (
          <Button onClick={handleImport}>
            <Trans>Import</Trans>
          </Button>
        )}
      </DialogFooter>
    </DialogContent>
  )
}
