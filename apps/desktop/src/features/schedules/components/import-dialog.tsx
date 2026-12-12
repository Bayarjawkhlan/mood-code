import { plural } from '@lingui/core/macro'
import { Trans, useLingui } from '@lingui/react/macro'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { ipc } from '@/lib/ipc'
import type { ImportableTask } from '@/lib/ipc'
import { importTasks } from '../utils'

type ImportDialogProps = { onClose: () => void }

export const ImportDialog = ({ onClose }: ImportDialogProps) => {
  const { t } = useLingui()

  const [tasks, setTasks] = useState<Array<ImportableTask> | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set())
  const [isImporting, setIsImporting] = useState(false)

  useEffect(() => {
    let cancelled = false
    ipc
      .scheduleImportList()
      .then((found) => {
        if (!cancelled) setTasks(found)
      })
      .catch((reason: unknown) => {
        if (!cancelled) setError(String(reason))
      })
    return () => {
      cancelled = true
    }
  }, [])

  const handleToggle = (folder: string, checked: boolean) =>
    setChosen((current) => {
      const next = new Set(current)
      if (checked) next.add(folder)
      else next.delete(folder)
      return next
    })

  const handleImport = async () => {
    setIsImporting(true)
    const imported = await importTasks((tasks ?? []).filter((task) => chosen.has(task.folder)))
    if (imported > 0) {
      toast.success(plural(imported, { one: 'Imported # paused automation', other: 'Imported # paused automations' }), {
        description: t`Set a time on each, then turn the task off in Claude desktop so it does not run twice.`
      })
    }
    onClose()
  }

  const count = chosen.size
  return (
    <Dialog open onOpenChange={(open) => (open ? null : onClose())}>
      <DialogContent className='sm:max-w-lg'>
        <DialogHeader>
          <DialogTitle>
            <Trans>Import from Claude desktop</Trans>
          </DialogTitle>
          <DialogDescription>
            <Trans>
              Copies the instructions of Claude desktop’s scheduled tasks. Imported automations start paused and run
              only by hand until you set a time; turn the task off in Claude desktop so it does not run twice. Claude’s
              files are not changed.
            </Trans>
          </DialogDescription>
        </DialogHeader>
        <div className='flex max-h-80 flex-col gap-1 overflow-y-auto'>
          {error ? <p className='text-sm text-destructive'>{error}</p> : null}
          {tasks === null && !error ? (
            <p className='text-sm text-muted-foreground'>
              <Trans>Looking for tasks…</Trans>
            </p>
          ) : null}
          {tasks?.length === 0 ? (
            <p className='text-sm text-muted-foreground'>
              <Trans>No tasks in ~/.claude/scheduled-tasks.</Trans>
            </p>
          ) : null}
          {tasks?.map((task) => (
            <label
              key={task.folder}
              className='flex cursor-pointer items-start gap-2.5 rounded-md px-2 py-1.5 hover:bg-accent/50'
            >
              <Checkbox
                className='mt-0.5'
                checked={chosen.has(task.folder)}
                onCheckedChange={(checked) => handleToggle(task.folder, checked === true)}
              />
              <span className='flex min-w-0 flex-col'>
                <span className='truncate text-[13px] font-medium'>{task.name}</span>
                <span className='line-clamp-2 text-xs text-muted-foreground'>
                  {task.description || t`No description`}
                </span>
              </span>
            </label>
          ))}
        </div>
        <DialogFooter>
          <Button type='button' variant='ghost' onClick={onClose}>
            <Trans>Cancel</Trans>
          </Button>
          <Button type='button' disabled={chosen.size === 0 || isImporting} onClick={() => void handleImport()}>
            {chosen.size > 0 ? <Trans>Import {count}</Trans> : <Trans>Import</Trans>}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
