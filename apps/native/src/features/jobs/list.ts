import { type JobInput, type ListedJob, MAX_JOB_TITLE_CHARS, MAX_NEW_JOBS } from '@mood-code/protocol'

export type ListRow = { key: string; title: string; picked: boolean; job: ListedJob }

export const listRows = (jobs: readonly ListedJob[]): ListRow[] =>
  jobs.slice(0, MAX_NEW_JOBS).map((job, index) => ({ key: String(index), title: job.title, picked: true, job }))

export function listInputs(rows: readonly ListRow[], projectId: string | null): JobInput[] {
  return rows.flatMap(({ title, picked, job }) => {
    const name = title.trim().slice(0, MAX_JOB_TITLE_CHARS)
    if (!picked || name === '') return []
    return [
      {
        title: name,
        ...(job.description !== '' && { description: job.description }),
        ...(projectId !== null && { projectId }),
        ...(job.doneWhen.length > 0 && { doneWhen: job.doneWhen })
      }
    ]
  })
}
