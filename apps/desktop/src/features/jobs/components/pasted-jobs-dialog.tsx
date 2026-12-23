import { Plural, Trans, useLingui } from '@lingui/react/macro'
import { useMemo, useState } from 'react'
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
import { ProjectAvatar } from '@/features/workspace/components/project-avatar'
import { newId, useWorkspace } from '@/features/workspace/store'
import type { ProjectId } from '@/features/workspace/types'
import { ChevronDownIcon } from 'lucide-react'
import { useJobDialogs } from '../dialogs'
import { jobsInText } from '../lists'
import { addJobs, defaultProjectId, emptyDraft } from '../utils'
import { ProjectSelect } from './project-select'

export const PastedJobsDialog = () => {
  const pasted = useJobDialogs((state) => state.pasted)
  const setPasted = useJobDialogs((state) => state.setPasted)

  return (
    <Dialog open={pasted !== null} onOpenChange={(open) => (open ? null : setPasted(null))}>
      <DialogContent className='flex max-h-[80vh] flex-col gap-4 sm:max-w-xl'>
        {pasted ? <PastedJobs text={pasted.text} onDone={() => setPasted(null)} /> : null}
      </DialogContent>
    </Dialog>
  )
}

const PastedJobs = ({ text, onDone }: { text: string; onDone: () => void }) => {
  const { t } = useLingui()

  const [projectId, setProjectId] = useState<ProjectId | null>(() => defaultProjectId())
  const project = useWorkspace((state) => state.projects.find((candidate) => candidate.id === projectId) ?? null)
  const listed = useMemo(() => jobsInText(text), [text])
  const [left, setLeft] = useState<ReadonlySet<number>>(new Set())

  const toggle = (index: number) => {
    const next = new Set(left)
    if (!next.delete(index)) next.add(index)
    setLeft(next)
  }

  const handleAdd = () => {
    const drafts = listed
      .filter((_job, index) => !left.has(index))
      .map((job) => ({
        ...emptyDraft(projectId),
        title: job.title,
        description: job.description,
        doneWhen: job.doneWhen.map((check) => ({ id: newId(), text: check }))
      }))
    if (addJobs(drafts).length > 0) onDone()
  }

  const count = listed.length - left.size
  return (
    <>
      <DialogHeader>
        <DialogTitle>
          <Trans>One job for each item</Trans>
        </DialogTitle>
        <DialogDescription>
          <Trans>They come into Pending in this order. Nothing starts yet.</Trans>
        </DialogDescription>
      </DialogHeader>
      <ProjectSelect
        value={projectId}
        onChange={setProjectId}
        trigger={
          <Button variant='outline' size='sm' className='w-fit'>
            <ProjectAvatar project={project} size='sm' />
            {project?.name ?? t`Pick a project`}
            <ChevronDownIcon data-icon='inline-end' />
          </Button>
        }
      />
      <ul className='min-h-0 flex-1 overflow-y-auto border-y border-line'>
        {listed.map((job, index) => {
          const points = job.doneWhen.length
          return (
            <li key={index} className='border-b border-line last:border-b-0'>
              <label className='flex cursor-default items-start gap-2.5 py-2'>
                <Checkbox checked={!left.has(index)} onCheckedChange={() => toggle(index)} className='mt-0.5' />
                <span className='flex min-w-0 flex-1 flex-col gap-0.5'>
                  <span className='text-[13px] wrap-anywhere text-foreground'>{job.title}</span>
                  {job.description === '' ? null : (
                    <span className='line-clamp-2 text-[12px] wrap-anywhere text-muted-foreground'>
                      {job.description}
                    </span>
                  )}
                  {points === 0 ? null : (
                    <span className='text-[12px] text-muted-foreground'>
                      <Plural value={points} one='Done when: # point' other='Done when: # points' />
                    </span>
                  )}
                </span>
              </label>
            </li>
          )
        })}
      </ul>
      <DialogFooter>
        <Button variant='ghost' onClick={onDone}>
          <Trans>Cancel</Trans>
        </Button>
        <Button disabled={count === 0 || projectId === null} onClick={handleAdd}>
          <Plural value={count} one='Add # job' other='Add # jobs' />
        </Button>
      </DialogFooter>
    </>
  )
}
