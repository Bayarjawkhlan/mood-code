import { Trans, useLingui } from '@lingui/react/macro'
import type { KeyboardEvent, ReactNode } from 'react'
import { useNavigate } from '@tanstack/react-router'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { useEditor } from '@/features/editor/store'
import { baseName } from '@/features/files/paths'
import { revealInFinder } from '@/features/files/utils'
import { showCode } from '@/features/previews/view-mode'
import { openPage } from '@/features/shell/utils'
import { ComboKeys } from '@/features/shortcuts/components/combo-keys'
import { IconTooltip } from '@/features/shortcuts/components/icon-button'
import { useCommandKeys } from '@/features/shortcuts/store'
import { comboFromEvent } from '@/features/shortcuts/utils'
import { copyToClipboard } from '@/features/sidebar/utils'
import { shortPath } from '@/features/skills/filter'
import { cn } from '@/lib/utils'
import { EllipsisIcon, FileIcon, FolderOpenIcon, LinkIcon, RotateCwIcon, TriangleAlertIcon } from 'lucide-react'
import { isDirty, useHub } from '../store'
import { guardLeave, keepMine, reloadHubFile, saveHubFile } from '../utils'
import { CodeEditor } from './code-editor'

type HubEditorProps = { meta?: ReactNode; actions?: ReactNode; menu?: ReactNode; body?: ReactNode }

export const HubEditor = ({ meta, actions, menu, body }: HubEditorProps) => {
  const { t } = useLingui()
  const navigate = useNavigate()
  const open = useHub((state) => state.open)
  const draft = useHub((state) => state.draft)
  const isEdited = useHub(isDirty)
  const diskVersion = useHub((state) => state.diskVersion)
  const invalid = useHub((state) => state.invalid)
  const isSaving = useHub((state) => state.isSaving)
  const home = useHub((state) => state.agents?.home ?? '')
  const setDraft = useHub((state) => state.setDraft)
  const saveKeys = useCommandKeys('editor.save')

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.defaultPrevented || saveKeys === null || comboFromEvent(event.nativeEvent) !== saveKeys) return
    event.preventDefault()
    void saveHubFile()
  }

  const handleOpenInEditor = (path: string) =>
    guardLeave(() => {
      openPage('workspace', navigate)
      showCode(path)
      useEditor.getState().openFile(path)
    })

  if (!open) return null

  const line = invalid?.line ?? null
  const reason = invalid?.message ?? ''
  const canSave = (isEdited || !open.exists) && diskVersion === null && !isSaving
  return (
    <div className='flex min-h-0 min-w-0 flex-1 flex-col' onKeyDown={handleKeyDown}>
      <header className='flex min-h-14 shrink-0 items-center gap-2 border-b border-line px-5'>
        <div className='flex min-w-0 flex-1 flex-col'>
          <h2 className='truncate text-[13.5px] font-medium'>{baseName(open.path)}</h2>
          <span className='truncate font-mono text-[11px] text-muted-foreground'>{shortPath(open.path, home)}</span>
        </div>
        <span className='flex shrink-0 items-center gap-1.5 font-mono text-[11.5px] text-muted-foreground'>
          {isEdited ? (
            <>
              <span aria-hidden className='size-1.5 rounded-full bg-warn' />
              <span className='text-warn'>
                <Trans>Edited</Trans>
              </span>
              {saveKeys ? <ComboKeys combo={saveKeys} /> : null}
            </>
          ) : open.exists ? (
            <Trans>Saved</Trans>
          ) : (
            <Trans>Not created yet</Trans>
          )}
        </span>
        {actions}
        <IconTooltip label={t`Copy path`}>
          <Button
            size='icon-sm'
            variant='ghost'
            aria-label={t`Copy path`}
            onClick={() => void copyToClipboard(open.path, t`Path`)}
          >
            <LinkIcon />
          </Button>
        </IconTooltip>
        <IconTooltip label={t`Show in Finder`}>
          <Button
            size='icon-sm'
            variant='ghost'
            aria-label={t`Show in Finder`}
            disabled={!open.exists}
            onClick={() => revealInFinder(open.path)}
          >
            <FolderOpenIcon />
          </Button>
        </IconTooltip>
        <IconTooltip label={t`Open in an editor tab`}>
          <Button
            size='icon-sm'
            variant='ghost'
            aria-label={t`Open in an editor tab`}
            disabled={!open.exists}
            onClick={() => handleOpenInEditor(open.path)}
          >
            <FileIcon />
          </Button>
        </IconTooltip>
        <IconTooltip label={t`Reload from disk`}>
          <Button
            size='icon-sm'
            variant='ghost'
            aria-label={t`Reload from disk`}
            onClick={() => guardLeave(() => void reloadHubFile())}
          >
            <RotateCwIcon />
          </Button>
        </IconTooltip>
        {menu ? (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button size='icon-sm' variant='ghost' aria-label={t`More actions`}>
                <EllipsisIcon />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align='end'>{menu}</DropdownMenuContent>
          </DropdownMenu>
        ) : null}
        <Button
          size='sm'
          variant={canSave ? 'default' : 'secondary'}
          disabled={!canSave}
          onClick={() => void saveHubFile()}
        >
          <Trans>Save</Trans>
        </Button>
      </header>
      {meta ? (
        <div className='flex min-h-10 shrink-0 flex-wrap items-center gap-x-3 gap-y-1 border-b border-line px-5 py-2 text-[12px] text-fg2'>
          {meta}
        </div>
      ) : null}
      {diskVersion !== null ? (
        <div
          role='alert'
          className='flex shrink-0 items-center gap-3 border-b border-line bg-warn/10 px-5 py-2 text-[12.5px]'
        >
          <TriangleAlertIcon className='size-4 shrink-0 text-warn' />
          <span className='flex-1'>
            <Trans>This file changed on disk while you were editing it.</Trans>
          </span>
          <Button size='sm' variant='secondary' onClick={keepMine}>
            <Trans>Keep mine</Trans>
          </Button>
          <Button size='sm' onClick={() => void reloadHubFile()}>
            <Trans>Reload</Trans>
          </Button>
        </div>
      ) : null}
      {invalid ? (
        <div
          role='alert'
          className={cn('flex shrink-0 items-start gap-3 border-b border-line bg-bad/10 px-5 py-2 text-[12.5px]')}
        >
          <TriangleAlertIcon className='mt-0.5 size-4 shrink-0 text-bad' />
          <span className='min-w-0 flex-1 font-mono text-[11.5px] break-words'>
            {line === null ? (
              <Trans>Not saved: {reason}</Trans>
            ) : (
              <Trans>
                Not saved, line {line}: {reason}
              </Trans>
            )}
          </span>
        </div>
      ) : null}
      {body ?? (
        <CodeEditor key={`${open.path}:${open.revision}`} path={open.path} initial={draft} onChange={setDraft} />
      )}
    </div>
  )
}
