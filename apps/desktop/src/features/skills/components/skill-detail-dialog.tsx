import { Trans, useLingui } from '@lingui/react/macro'
import { useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import { useNavigate } from '@tanstack/react-router'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { Spinner } from '@/components/ui/spinner'
import { revealInFinder } from '@/features/files/utils'
import { IconButton } from '@/features/shortcuts/components/icon-button'
import { copyToClipboard } from '@/features/sidebar/utils'
import { MEDIUM_DATE, formatDate, useDateFormat } from '@/lib/dates'
import { useTranslate } from '@/lib/i18n'
import { ipc } from '@/lib/ipc'
import type { Skill } from '@/lib/ipc'
import { CopyIcon, FileCodeIcon, FolderOpenIcon, Trash2Icon } from 'lucide-react'
import { AGENT_LABELS } from '../constants'
import { shortPath } from '../filter'
import { openSkillInEditor, sourceName } from '../utils'
import { DeleteSkillDialog } from './delete-skill-dialog'
import { SkillMarkdown } from './skill-markdown'

const Field = ({ label, children }: { label: ReactNode; children: ReactNode }) => (
  <div className='contents'>
    <dt className='text-muted-foreground'>{label}</dt>
    <dd className='min-w-0'>{children}</dd>
  </div>
)

type SkillDetailDialogProps = { skill: Skill; home: string; onClose: () => void }

export const SkillDetailDialog = ({ skill, home, onClose }: SkillDetailDialogProps) => {
  const navigate = useNavigate()
  const { t } = useLingui()
  const translate = useTranslate()
  useDateFormat()

  const [text, setText] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [isDeleting, setDeleting] = useState(false)

  useEffect(() => {
    let isCancelled = false
    ipc
      .readFile(skill.file)
      .then((contents) => {
        if (!isCancelled) setText(contents)
      })
      .catch((reason: unknown) => {
        if (!isCancelled) setError(String(reason))
      })
    return () => {
      isCancelled = true
    }
  }, [skill.file, skill.updatedAt])

  const isPlugin = skill.source.type === 'plugin'
  const agents = skill.agents.map((agent) => translate(AGENT_LABELS[agent])).join(', ')
  return (
    <>
      <Dialog open={!isDeleting} onOpenChange={(open) => (open ? null : onClose())}>
        <DialogContent
          className='flex max-h-[85vh] flex-col gap-4 sm:max-w-2xl'
          onOpenAutoFocus={(event) => event.preventDefault()}
        >
          <DialogHeader>
            <DialogTitle className='break-words'>{skill.name}</DialogTitle>
            <p className='text-xs text-muted-foreground'>{sourceName(skill.source)}</p>
            <DialogDescription className='select-text'>{skill.description}</DialogDescription>
          </DialogHeader>
          <dl className='grid grid-cols-[5rem_1fr] items-baseline gap-x-3 gap-y-1.5 text-[13px]'>
            <Field label={<Trans>Agents</Trans>}>{agents}</Field>
            <Field label={<Trans>Updated</Trans>}>
              {skill.updatedAt > 0 ? formatDate(skill.updatedAt, MEDIUM_DATE) : '—'}
            </Field>
            <Field label={<Trans>Path</Trans>}>
              <span className='flex min-w-0 items-center gap-1'>
                <span className='truncate font-mono text-xs select-text' title={skill.file}>
                  {shortPath(skill.file, home)}
                </span>
                <IconButton
                  label={t`Copy path`}
                  size='icon-xs'
                  onClick={() => void copyToClipboard(skill.file, t`Path`)}
                >
                  <CopyIcon />
                </IconButton>
              </span>
            </Field>
            {skill.copies.length > 0 ? (
              <Field label={<Trans>Copies</Trans>}>
                <ul className='flex flex-col gap-0.5'>
                  {skill.copies.map((copy) => (
                    <li key={copy} className='truncate font-mono text-xs select-text' title={copy}>
                      {shortPath(copy, home)}
                    </li>
                  ))}
                </ul>
              </Field>
            ) : null}
          </dl>
          <div className='min-h-0 flex-1 overflow-y-auto rounded-md border px-4 py-3'>
            {text !== null ? (
              <SkillMarkdown text={text} />
            ) : error ? (
              <p className='text-sm text-destructive'>{error}</p>
            ) : (
              <Spinner className='mx-auto' />
            )}
          </div>
          {isPlugin ? (
            <p className='text-xs text-muted-foreground'>
              <Trans>Remove the plugin to remove this skill.</Trans>
            </p>
          ) : null}
          <DialogFooter className='sm:justify-between'>
            <div className='flex gap-2'>
              <Button variant='secondary' size='sm' onClick={() => revealInFinder(skill.file)}>
                <FolderOpenIcon data-icon='inline-start' />
                <Trans>Reveal file</Trans>
              </Button>
              <Button variant='secondary' size='sm' onClick={() => openSkillInEditor(skill, navigate)}>
                <FileCodeIcon data-icon='inline-start' />
                <Trans>Open in editor</Trans>
              </Button>
            </div>
            {isPlugin ? null : (
              <Button variant='ghost' size='sm' className='text-destructive' onClick={() => setDeleting(true)}>
                <Trash2Icon data-icon='inline-start' />
                <Trans>Delete…</Trans>
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <DeleteSkillDialog
        skill={skill}
        home={home}
        open={isDeleting}
        onOpenChange={(open) => (open ? null : setDeleting(false))}
      />
    </>
  )
}
