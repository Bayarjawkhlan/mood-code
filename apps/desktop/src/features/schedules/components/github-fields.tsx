import { Trans, useLingui } from '@lingui/react/macro'
import { useState } from 'react'
import type { ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { repoFromInput } from '@/features/bots/views'
import { useTranslate } from '@/lib/i18n'
import type { EventFilter, GithubEvent } from '@/lib/ipc'
import { PlusIcon, XIcon } from 'lucide-react'
import { FILTER_FIELDS, FILTER_OPS, MAX_FILTERS, MAX_REPOS } from '../constants'
import { useSchedules } from '../store'
import { EditorField } from './editor-layout'
import { OptionSelect } from './option-select'

type GithubWhen<E> = { type: 'github'; event: E; repos: Array<string>; filters: Array<EventFilter> }

const NEW_FILTER: EventFilter = { field: 'title', op: 'contains', value: '' }

const DRAFT_VALUES = ['true', 'false'] as const

type GithubFieldsProps<E extends GithubEvent> = {
  when: GithubWhen<E>
  events: ReadonlyArray<{ value: E; label: string }>
  suggested: ReadonlyArray<string>
  // Replaces the line on how often GitHub is checked.
  hint?: ReactNode
  onChange: (when: GithubWhen<E>) => void
}

export const GithubFields = <E extends GithubEvent>({
  when,
  events,
  suggested,
  hint,
  onChange
}: GithubFieldsProps<E>) => {
  const { t } = useLingui()
  const translate = useTranslate()
  const github = useSchedules((state) => state.status?.github)

  const [repoInput, setRepoInput] = useState('')

  const has = (repo: string) => when.repos.some((known) => known.toLowerCase() === repo.toLowerCase())

  const addRepo = (repo: string | null) => {
    if (repo === null || when.repos.length >= MAX_REPOS) return
    if (!has(repo)) onChange({ ...when, repos: [...when.repos, repo] })
    setRepoInput('')
  }

  const changeFilter = (index: number, filter: EventFilter) =>
    onChange({ ...when, filters: when.filters.map((other, at) => (at === index ? filter : other)) })

  const handleFieldChange = (index: number, field: EventFilter['field']) => {
    const filter = when.filters[index]
    if (!filter) return
    if (field === 'draft') changeFilter(index, { field, op: 'is', value: 'false' })
    else changeFilter(index, { ...filter, field, value: filter.field === 'draft' ? '' : filter.value })
  }

  const missing = suggested.filter((repo) => !has(repo))
  const problem = github?.state === 'error' ? github.message : null
  return (
    <div className='flex flex-col gap-3.5'>
      <EditorField label={t`Event`}>
        <OptionSelect
          label={t`Event`}
          value={when.event}
          options={events}
          onChange={(event) => onChange({ ...when, event })}
          className='w-72'
        />
      </EditorField>
      <EditorField
        label={t`Repositories`}
        hint={
          hint ??
          (when.event === 'reviewRequested' ? (
            <Trans>Starts it when someone asks you, the account gh is signed in to, for a review.</Trans>
          ) : (
            <Trans>Checked every minute with gh while this Mac is awake, and up to 24 hours back after a break.</Trans>
          ))
        }
      >
        <div className='flex flex-wrap items-center gap-1.5'>
          {when.repos.map((repo) => (
            <span
              key={repo}
              className='flex items-center gap-1 rounded-[3px] border border-line2 py-0.5 pr-0.5 pl-1.5 font-mono text-[11.5px] text-fg2'
            >
              {repo}
              <button
                type='button'
                aria-label={t`Remove ${repo}`}
                onClick={() => onChange({ ...when, repos: when.repos.filter((other) => other !== repo) })}
                className='icon-action size-4 [&_svg]:size-3'
              >
                <XIcon />
              </button>
            </span>
          ))}
          {missing.map((repo) => (
            <Button key={repo} type='button' size='xs' variant='ghost' onClick={() => addRepo(repo)}>
              <PlusIcon data-icon='inline-start' />
              <span className='font-mono'>{repo}</span>
            </Button>
          ))}
          <Input
            value={repoInput}
            onChange={(event) => setRepoInput(event.target.value)}
            onKeyDown={(event) => {
              if (event.key !== 'Enter') return
              event.preventDefault()
              addRepo(repoFromInput(repoInput))
            }}
            placeholder={t`owner/name`}
            aria-label={t`Repository to watch`}
            autoComplete='off'
            spellCheck={false}
            className='h-7 w-44 font-mono md:text-[12px]'
          />
          <Button
            type='button'
            size='sm'
            variant='secondary'
            disabled={repoFromInput(repoInput) === null}
            onClick={() => addRepo(repoFromInput(repoInput))}
          >
            <Trans>Add</Trans>
          </Button>
        </div>
      </EditorField>
      <EditorField
        label={t`Only when`}
        hint={when.filters.length > 1 ? <Trans>All of these must match.</Trans> : undefined}
      >
        <div className='flex flex-col gap-1.5'>
          {when.filters.map((filter, index) => (
            <div key={index} className='flex flex-wrap items-center gap-1.5'>
              <OptionSelect
                label={t`What to compare`}
                value={filter.field}
                options={FILTER_FIELDS.map((field) => ({ value: field.id, label: translate(field.label) }))}
                onChange={(field) => handleFieldChange(index, field)}
                className='w-36'
              />
              {filter.field === 'draft' ? (
                <OptionSelect
                  label={t`Draft`}
                  value={filter.value === 'true' ? 'true' : 'false'}
                  options={DRAFT_VALUES.map((value) => ({ value, label: value === 'true' ? t`Yes` : t`No` }))}
                  onChange={(value) => changeFilter(index, { field: 'draft', op: 'is', value })}
                  className='w-28'
                />
              ) : (
                <>
                  <OptionSelect
                    label={t`How to compare`}
                    value={filter.op}
                    options={FILTER_OPS.map((op) => ({ value: op.id, label: translate(op.label) }))}
                    onChange={(op) => changeFilter(index, { ...filter, op })}
                    className='w-28'
                  />
                  <Input
                    aria-label={t`Value`}
                    value={filter.value}
                    autoComplete='off'
                    spellCheck={false}
                    onChange={(event) => changeFilter(index, { ...filter, value: event.target.value })}
                    className='h-8 w-44 md:text-[13px]'
                  />
                </>
              )}
              <button
                type='button'
                aria-label={t`Remove this condition`}
                onClick={() => onChange({ ...when, filters: when.filters.filter((_, at) => at !== index) })}
                className='icon-action'
              >
                <XIcon />
              </button>
            </div>
          ))}
          {when.filters.length < MAX_FILTERS ? (
            <Button
              type='button'
              size='sm'
              variant='ghost'
              className='w-fit'
              onClick={() => onChange({ ...when, filters: [...when.filters, NEW_FILTER] })}
            >
              <PlusIcon data-icon='inline-start' />
              <Trans>Add condition</Trans>
            </Button>
          ) : null}
        </div>
      </EditorField>
      {problem ? <p className='text-[12px] text-bad'>{problem}</p> : null}
    </div>
  )
}
