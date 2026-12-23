import { Plural, Trans, useLingui } from '@lingui/react/macro'
import { useState } from 'react'
import type { Ref } from 'react'
import { IconTooltip } from '@/features/shortcuts/components/icon-button'
import { ProjectAvatar } from '@/features/workspace/components/project-avatar'
import { useWorkspace } from '@/features/workspace/store'
import type { ProjectId } from '@/features/workspace/types'
import { MaximizeIcon } from 'lucide-react'
import { useJobDialogs } from '../dialogs'
import { useTextDraft } from '../drafts'
import { jobsInText } from '../lists'
import { useJobs } from '../store'
import { addJobs, defaultProjectId, emptyDraft, openNewJob } from '../utils'
import { ProjectSelect } from './project-select'

type QuickAddProps = { ref?: Ref<HTMLTextAreaElement>; onLeave: () => void }

export const QuickAdd = ({ ref, onLeave }: QuickAddProps) => {
  const { t } = useLingui()
  const projectFilter = useJobs((state) => state.projectFilter)
  const setPasted = useJobDialogs((state) => state.setPasted)
  const setBreakingDown = useJobDialogs((state) => state.setBreakingDown)

  const [text, setText] = useTextDraft('quickAdd')
  const [, setGoal] = useTextDraft('goal')
  const [picked, setPicked] = useState<ProjectId | null>(null)
  const [offered, setOffered] = useState<{ text: string; count: number } | null>(null)

  const projectId = projectFilter ?? picked ?? defaultProjectId()
  const project = useWorkspace((state) => state.projects.find((candidate) => candidate.id === projectId) ?? null)

  const clear = () => {
    setText('')
    setOffered(null)
  }

  const handleAdd = () => {
    const title = text.trim()
    if (title === '' || projectId === null) return
    if (addJobs([{ ...emptyDraft(projectId), title }]).length > 0) clear()
  }

  const handleKeyDown = (event: React.KeyboardEvent) => {
    if (event.nativeEvent.isComposing) return
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault()
      if (event.metaKey) handleOpen()
      else handleAdd()
    } else if (event.key === 'Escape') {
      event.preventDefault()
      if (text === '') onLeave()
      else clear()
    } else if (event.key === 'ArrowDown' && text === '') {
      event.preventDefault()
      onLeave()
    }
  }

  // The list is offered, never made on its own: the paste may as well be one long job.
  const handlePaste = (event: React.ClipboardEvent) => {
    const pasted = event.clipboardData.getData('text/plain')
    const count = jobsInText(pasted).length
    if (count > 1) setOffered({ text: pasted, count })
  }

  const handleOffer = () => {
    if (!offered) return
    setPasted({ text: offered.text })
    clear()
  }

  const handleBreakDown = () => {
    if (!offered) return
    setGoal(offered.text)
    setBreakingDown(true)
    clear()
  }

  const handleOpen = () => {
    const [title = '', ...rest] = text.trim().split('\n')
    openNewJob({ projectId, title, description: rest.join('\n').trim() })
    clear()
  }

  const count = offered?.count ?? 0
  return (
    <div className='flex shrink-0 flex-col gap-1'>
      <div className='flex items-start gap-1.5 input-field rounded-[3px] px-2 py-1.5'>
        <ProjectSelect
          value={projectId}
          disabled={projectFilter !== null}
          onChange={setPicked}
          trigger={
            <button
              type='button'
              aria-label={project ? t`Project: ${project.name}` : t`Pick a project`}
              title={project?.name}
              disabled={projectFilter !== null}
              className='flex h-[18px] shrink-0 items-center rounded-[2px] focus-ring'
            >
              <ProjectAvatar project={project} size='sm' />
            </button>
          }
        />
        <textarea
          ref={ref}
          rows={1}
          value={text}
          data-quick-add
          aria-label={t`New job`}
          placeholder={projectId === null ? t`Add a project first` : t`New job…`}
          disabled={projectId === null}
          onChange={(event) => {
            setText(event.target.value)
            if (event.target.value === '') setOffered(null)
          }}
          onPaste={handlePaste}
          onKeyDown={handleKeyDown}
          className='[field-sizing:content] max-h-32 min-w-0 flex-1 resize-none bg-transparent text-[13px] leading-[18px] outline-none placeholder:text-muted-foreground'
        />
        <IconTooltip label={t`Write it out`}>
          <button
            type='button'
            aria-label={t`Write it out`}
            disabled={projectId === null}
            onClick={handleOpen}
            className='-mr-1 icon-action shrink-0 focus-ring'
          >
            <MaximizeIcon />
          </button>
        </IconTooltip>
      </div>
      {offered ? (
        <div
          role='status'
          className='flex flex-wrap items-center gap-x-2 gap-y-1 rounded-[3px] bg-raise px-2 py-1.5 text-[12px] text-fg2'
        >
          <span className='min-w-0 flex-1'>
            <Plural value={count} other='This is a list of # items.' />
          </span>
          <button type='button' onClick={handleOffer} className='text-foreground underline focus-ring'>
            <Plural value={count} other='Make # jobs' />
          </button>
          <button type='button' onClick={handleBreakDown} className='text-foreground underline focus-ring'>
            <Trans>Let an agent plan it…</Trans>
          </button>
          <button type='button' onClick={() => setOffered(null)} className='text-foreground underline focus-ring'>
            <Trans>Keep as one</Trans>
          </button>
        </div>
      ) : null}
    </div>
  )
}
