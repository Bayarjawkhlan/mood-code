import { Plural, Trans, useLingui } from '@lingui/react/macro'
import { useEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle
} from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Spinner } from '@/components/ui/spinner'
import { ipc } from '@/lib/ipc'
import type { SkillInspection, SkillProjectRef } from '@/lib/ipc'
import { ArrowLeftIcon } from 'lucide-react'
import { AUTO_CHECK_LIMIT, HOME_TARGET } from '../constants'
import { installSkills, skillProjects } from '../utils'
import { InstallReview } from './install-review'

type Review = { inspection: SkillInspection; checked: ReadonlySet<string>; selectedKey: string | null }

const takenOf = (review: Review | null) =>
  review?.inspection.skills.filter((skill) => skill.exists && review.checked.has(skill.key)) ?? []

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error))

export const InstallDialog = ({ onClose }: { onClose: () => void }) => {
  const { t } = useLingui()

  const inspectionId = useRef<string | null>(null)
  const [projects] = useState<Array<SkillProjectRef>>(skillProjects)
  const [link, setLink] = useState('')
  const [target, setTarget] = useState(HOME_TARGET)
  const [isFetching, setFetching] = useState(false)
  const [isInstalling, setInstalling] = useState(false)
  const [isConfirmingReplace, setConfirmingReplace] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [review, setReview] = useState<Review | null>(null)

  // Closing without installing drops the downloaded files.
  useEffect(
    () => () => {
      const id = inspectionId.current
      if (id) void ipc.skillsDiscard(id).catch((reason: unknown) => console.error('Could not discard', reason))
    },
    []
  )

  const project = projects.find((candidate) => candidate.id === target) ?? null

  const handleInspect = async (event: FormEvent) => {
    event.preventDefault()
    if (link.trim() === '' || isFetching) return
    setError(null)
    setFetching(true)
    try {
      const inspection = await ipc.skillsInspect(link, project?.path ?? null)
      inspectionId.current = inspection.id
      const keys = inspection.skills.map((skill) => skill.key)
      setReview({
        inspection,
        checked: new Set(keys.length <= AUTO_CHECK_LIMIT ? keys : []),
        selectedKey: keys[0] ?? null
      })
    } catch (reason) {
      setError(errorText(reason))
    } finally {
      setFetching(false)
    }
  }

  const handleToggle = (key: string, isChecked: boolean) =>
    setReview((current) => {
      if (!current) return current
      const checked = new Set(current.checked)
      if (isChecked) checked.add(key)
      else checked.delete(key)
      return { ...current, checked }
    })

  const handleBack = () => {
    setReview(null)
    setError(null)
  }

  const handleInstall = async (replace: boolean) => {
    if (!review) return
    setConfirmingReplace(false)
    setInstalling(true)
    setError(null)
    try {
      await installSkills(review.inspection.id, [...review.checked], project, replace)
      inspectionId.current = null
      onClose()
    } catch (reason) {
      inspectionId.current = null
      setReview(null)
      setError(errorText(reason))
    } finally {
      setInstalling(false)
    }
  }

  const handleInstallClick = () => {
    if (takenOf(review).length > 0) setConfirmingReplace(true)
    else void handleInstall(false)
  }

  const targetName = project?.name ?? t`Home`
  const count = review?.checked.size ?? 0
  const taken = takenOf(review)
  const takenCount = taken.length
  const takenNames = taken.map((skill) => skill.installName).join(', ')
  const source = review?.inspection.source ?? ''
  return (
    <>
      <Dialog open onOpenChange={(open) => (open ? null : onClose())}>
        <DialogContent
          className={review ? 'flex h-[80vh] flex-col gap-4 sm:max-w-4xl' : 'sm:max-w-lg'}
          onInteractOutside={(event) => {
            if (isFetching || isInstalling) event.preventDefault()
          }}
        >
          <DialogHeader>
            <DialogTitle>
              <Trans>Install from link</Trans>
            </DialogTitle>
            {review ? (
              <DialogDescription className='break-all'>
                <Trans>
                  From {source} into {targetName}. Check each skill and its scripts before you install it.
                </Trans>
              </DialogDescription>
            ) : (
              <DialogDescription>
                <Trans>Skills from GitHub, skills.sh, or a link to a SKILL.md or .zip file.</Trans>
              </DialogDescription>
            )}
          </DialogHeader>
          {review ? (
            <>
              <InstallReview
                skills={review.inspection.skills}
                checked={review.checked}
                selectedKey={review.selectedKey}
                onToggle={handleToggle}
                onSelect={(key) => setReview({ ...review, selectedKey: key })}
              />
              {error ? (
                <p role='alert' className='text-sm text-destructive'>
                  {error}
                </p>
              ) : null}
              <DialogFooter className='sm:justify-between'>
                <Button variant='ghost' onClick={handleBack} disabled={isInstalling}>
                  <ArrowLeftIcon data-icon='inline-start' />
                  <Trans>Back</Trans>
                </Button>
                <Button disabled={count === 0 || isInstalling} onClick={handleInstallClick}>
                  {isInstalling ? <Spinner data-icon='inline-start' /> : null}
                  <Plural value={count} one='Install # skill' other='Install # skills' />
                </Button>
              </DialogFooter>
            </>
          ) : (
            <form className='flex flex-col gap-4' onSubmit={(event) => void handleInspect(event)}>
              <div className='flex flex-col gap-1.5'>
                <Label htmlFor='skill-link'>
                  <Trans>Link</Trans>
                </Label>
                <Input
                  id='skill-link'
                  autoFocus
                  autoComplete='off'
                  spellCheck={false}
                  placeholder={t`GitHub link, owner/repo, or skill link`}
                  value={link}
                  disabled={isFetching}
                  aria-invalid={error !== null}
                  onChange={(event) => setLink(event.target.value)}
                />
                <p className='text-xs text-muted-foreground'>
                  <Trans>Nothing is installed until you review it.</Trans>
                </p>
              </div>
              <div className='flex flex-col gap-1.5'>
                <Label htmlFor='skill-target'>
                  <Trans>Project</Trans>
                </Label>
                <Select value={target} onValueChange={setTarget} disabled={isFetching}>
                  <SelectTrigger id='skill-target' className='w-full'>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectGroup>
                      <SelectItem value={HOME_TARGET}>
                        <Trans>None (install for all projects)</Trans>
                      </SelectItem>
                      {projects.map((item) => (
                        <SelectItem key={item.id} value={item.id}>
                          {item.name}
                        </SelectItem>
                      ))}
                    </SelectGroup>
                  </SelectContent>
                </Select>
              </div>
              {error ? (
                <p role='alert' className='text-sm text-destructive'>
                  {error}
                </p>
              ) : null}
              <DialogFooter>
                <Button type='button' variant='ghost' onClick={onClose}>
                  <Trans>Cancel</Trans>
                </Button>
                <Button type='submit' disabled={link.trim() === '' || isFetching}>
                  {isFetching ? <Spinner data-icon='inline-start' /> : null}
                  {isFetching ? <Trans>Fetching…</Trans> : <Trans>Inspect</Trans>}
                </Button>
              </DialogFooter>
            </form>
          )}
        </DialogContent>
      </Dialog>
      <AlertDialog open={isConfirmingReplace} onOpenChange={setConfirmingReplace}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              <Plural value={takenCount} one='Replace # skill?' other='Replace # skills?' />
            </AlertDialogTitle>
            <AlertDialogDescription>
              <Trans>
                Already in {targetName}: {takenNames}. Replace moves the old folders to the Trash first; nothing is
                merged.
              </Trans>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>
              <Trans>Cancel</Trans>
            </AlertDialogCancel>
            <AlertDialogAction variant='destructive' onClick={() => void handleInstall(true)}>
              <Trans>Replace</Trans>
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}
