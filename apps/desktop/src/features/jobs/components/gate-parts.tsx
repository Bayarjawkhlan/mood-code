import { Trans, useLingui } from '@lingui/react/macro'
import { IssueMarkdown } from '@/features/issues/components/issue-markdown'
import { openThreadById } from '@/features/threads/utils'
import { useWorkspace } from '@/features/workspace/store'
import { useTranslate } from '@/lib/i18n'
import { cn } from '@/lib/utils'
import { STAGE_LABELS } from '../constants'
import { useJobDialogs } from '../dialogs'
import { hasStage, recipeOf } from '../recipes'
import { checkState, inputLabel, reviewState } from '../results'
import { useJobs } from '../store'
import type { CheckRun, Finding, Job } from '../types'
import { DetailPart, TextButton } from './detail-part'
import { RunOutput } from './run-output'

export const PlanPart = ({ job }: { job: Job }) => {
  const translate = useTranslate()

  if (job.plan === null) return null
  return (
    <DetailPart title={translate(STAGE_LABELS.plan)}>
      <IssueMarkdown text={job.plan.text} />
    </DetailPart>
  )
}

export const OverlapPart = ({ job }: { job: Job }) => {
  const { t } = useLingui()
  const overlaps = useJobs((state) => state.overlaps.get(job.id))
  const openJob = useJobs((state) => state.openJob)

  if (!overlaps) return null
  return (
    <DetailPart title={t`Same files as other jobs`}>
      <ul className='flex flex-col'>
        {overlaps.map(({ file, others }) => (
          <li key={file} className='flex flex-col gap-0.5 border-b border-line py-1.5 last:border-b-0'>
            <span className='font-mono text-[11.5px] wrap-anywhere text-fg2'>{file}</span>
            <span className='flex flex-wrap gap-x-3 gap-y-0.5'>
              {others.map(({ id, title }) => (
                <button
                  key={id}
                  type='button'
                  onClick={() => openJob(id)}
                  className='rounded-[2px] text-left wrap-anywhere text-foreground underline decoration-line2 underline-offset-3 focus-ring hover:decoration-foreground'
                >
                  {title}
                </button>
              ))}
            </span>
          </li>
        ))}
      </ul>
      <p className='text-[12px] text-muted-foreground'>
        <Trans>
          Each works in its own worktree, so nothing is overwritten now. Merging the second one may conflict.
        </Trans>
      </p>
    </DetailPart>
  )
}

export const CheckPart = ({ job }: { job: Job }) => {
  const translate = useTranslate()
  const recipes = useJobs((state) => state.recipes)
  const command = useJobs((state) => (job.projectId === null ? null : (state.checks[job.projectId]?.command ?? null)))
  const setCheckFor = useJobDialogs((state) => state.setCheckFor)

  const { check, projectId } = job
  const inputs = job.change?.inputs ?? []
  if (check === null && !hasStage(recipeOf(job, recipes), 'check')) return null
  return (
    <DetailPart
      title={translate(STAGE_LABELS.check)}
      action={
        projectId === null ? null : (
          <TextButton onClick={() => setCheckFor(projectId)}>
            {command === null ? <Trans>Set a command</Trans> : <Trans>Change the command</Trans>}
          </TextButton>
        )
      }
    >
      {check ? (
        <CheckResult job={job} check={check} />
      ) : command === null ? (
        <p className='text-muted-foreground'>
          <Trans>This project has no check command, so Mood Code runs none and the job goes on without one.</Trans>
        </p>
      ) : (
        <p className='text-muted-foreground'>
          <Trans>
            Mood Code runs <code className='font-mono text-[11.5px] text-fg2'>{command}</code> once the agent hands in.
          </Trans>
        </p>
      )}
      {inputs.length === 0 ? null : (
        <div className='flex flex-col gap-1.5 border-l border-warn pl-3'>
          <p className='text-warn'>
            <Trans>This job changed what the check depends on, so a pass says less.</Trans>
          </p>
          <ul className='flex flex-col gap-1.5'>
            {inputs.map((input) => (
              <li key={input.path + input.why} className='flex flex-col gap-0.5'>
                <span className='wrap-anywhere text-fg2'>
                  <span className='font-mono text-[11.5px] text-foreground'>{input.path}</span> · {inputLabel(input)}
                </span>
                {input.detail === null ? null : (
                  <span className='font-mono text-[11.5px] wrap-anywhere whitespace-pre-wrap text-muted-foreground'>
                    {input.detail}
                  </span>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
    </DetailPart>
  )
}

const CheckResult = ({ job, check }: { job: Job; check: CheckRun }) => (
  <>
    <RunOutput run={check} />
    {checkState(job) === 'old' ? (
      <p className='text-[12px] text-warn'>
        <Trans>Files changed after this run, so it says nothing about them.</Trans>
      </p>
    ) : null}
  </>
)

export const ReviewPart = ({ job }: { job: Job }) => {
  const { t } = useLingui()
  const translate = useTranslate()
  const { review } = job
  const hasThread = useWorkspace((state) => state.threads.some((thread) => thread.id === review?.threadId))

  if (!review) return null
  const { by, verdict, summary, findings, threadId } = review
  return (
    <DetailPart
      title={translate(STAGE_LABELS.review)}
      action={
        hasThread ? (
          <TextButton onClick={() => openThreadById(threadId)}>
            <Trans>Open the reviewer’s thread</Trans>
          </TextButton>
        ) : null
      }
    >
      <p className={cn(verdict === 'changes' || verdict === 'none' ? 'text-warn' : 'text-foreground')}>
        {verdict === null ? (
          <Trans>{by} reads the change now.</Trans>
        ) : verdict === 'pass' ? (
          <Trans>{by} lets it pass.</Trans>
        ) : verdict === 'changes' ? (
          <Trans>{by} asks for changes.</Trans>
        ) : (
          <Trans>{by} gave no answer.</Trans>
        )}
      </p>
      {reviewState(job) === 'old' ? (
        <p className='text-[12px] text-warn'>
          <Trans>Files changed after this review, so it says nothing about them.</Trans>
        </p>
      ) : null}
      {summary === '' ? null : <IssueMarkdown text={summary} />}
      {findings.length === 0 ? null : (
        <ul aria-label={t`Findings`} className='flex flex-col'>
          {findings.map((finding, index) => (
            <FindingRow key={index} finding={finding} />
          ))}
        </ul>
      )}
    </DetailPart>
  )
}

const FindingRow = ({ finding: { severity, file, line, text } }: { finding: Finding }) => (
  <li className='flex flex-col gap-0.5 border-b border-line py-1.5 last:border-b-0'>
    <span className='flex flex-wrap items-baseline gap-x-2 text-[12px]'>
      <span className={severity === 'serious' ? 'text-warn' : 'text-muted-foreground'}>
        {severity === 'serious' ? <Trans>Serious</Trans> : <Trans>Minor</Trans>}
      </span>
      {file === null ? null : (
        <span className='font-mono text-[11.5px] wrap-anywhere text-fg2'>
          {line === null ? file : `${file}:${line}`}
        </span>
      )}
    </span>
    <span className='wrap-anywhere whitespace-pre-wrap text-foreground'>{text}</span>
  </li>
)
