import { Trans, useLingui } from '@lingui/react/macro'
import { Button } from '@/components/ui/button'
import { useSettings } from '@/features/settings/store'
import { IconTooltip } from '@/features/shortcuts/components/icon-button'
import { useWorkspace } from '@/features/workspace/store'
import { useTranslate } from '@/lib/i18n'
import { cn } from '@/lib/utils'
import { ArrowDownIcon, ArrowUpIcon, PencilIcon, PlusIcon, Trash2Icon } from 'lucide-react'
import { SAVED_PROMPT_KINDS } from '../constants'
import { useSavedPrompts } from '../store'
import type { SavedPrompt } from '../types'
import { deleteSavedPrompt, moveSavedPromptBy } from '../utils'

type SavedPromptRowProps = { prompt: SavedPrompt; isFirst: boolean; isLast: boolean }

const SavedPromptRow = ({ prompt, isFirst, isLast }: SavedPromptRowProps) => {
  const { t } = useLingui()
  const translate = useTranslate()

  const projectName = useWorkspace((state) =>
    prompt.projectId === null ? null : (state.projects.find((project) => project.id === prompt.projectId)?.name ?? null)
  )
  const edit = useSavedPrompts((state) => state.edit)

  const kind = SAVED_PROMPT_KINDS.find((item) => item.id === prompt.kind) ?? SAVED_PROMPT_KINDS[0]
  const { name } = prompt
  const scope = prompt.projectId === null ? t`All projects` : (projectName ?? t`A removed project`)
  return (
    <li className='group flex items-center gap-2 py-2.5 pr-3 pl-4'>
      <kind.icon aria-hidden className='size-4 shrink-0 text-muted-foreground' />
      <div className='flex min-w-0 flex-1 flex-col gap-0.5'>
        <div className='flex min-w-0 items-center gap-2 text-[13px] leading-5'>
          <span className='truncate font-medium text-foreground'>{prompt.name}</span>
          <span className='shrink-0 text-xs text-muted-foreground'>{translate(kind.label)}</span>
          <span aria-hidden className='text-xs text-muted-foreground'>
            ·
          </span>
          <span className='truncate text-xs text-muted-foreground'>{scope}</span>
        </div>
        <p
          title={prompt.text}
          className={cn('truncate text-xs text-muted-foreground', prompt.kind === 'command' && 'font-mono')}
        >
          {prompt.text.split('\n')[0]}
        </p>
      </div>
      <span className='flex shrink-0 items-center gap-0.5 opacity-60 group-focus-within:opacity-100 group-hover:opacity-100'>
        <IconTooltip label={t`Move up`}>
          <Button
            variant='ghost'
            size='icon-sm'
            aria-label={t`Move ${name} up`}
            disabled={isFirst}
            onClick={() => moveSavedPromptBy(prompt.id, -1)}
            className='text-muted-foreground hover:text-foreground'
          >
            <ArrowUpIcon />
          </Button>
        </IconTooltip>
        <IconTooltip label={t`Move down`}>
          <Button
            variant='ghost'
            size='icon-sm'
            aria-label={t`Move ${name} down`}
            disabled={isLast}
            onClick={() => moveSavedPromptBy(prompt.id, 1)}
            className='text-muted-foreground hover:text-foreground'
          >
            <ArrowDownIcon />
          </Button>
        </IconTooltip>
        <IconTooltip label={t`Edit`}>
          <Button
            variant='ghost'
            size='icon-sm'
            aria-label={t`Edit ${name}`}
            onClick={() => edit({ prompt })}
            className='text-muted-foreground hover:text-foreground'
          >
            <PencilIcon />
          </Button>
        </IconTooltip>
        <IconTooltip label={t`Delete`}>
          <Button
            variant='ghost'
            size='icon-sm'
            aria-label={t`Delete ${name}`}
            onClick={() => deleteSavedPrompt(prompt)}
            className='text-muted-foreground hover:text-destructive'
          >
            <Trash2Icon />
          </Button>
        </IconTooltip>
      </span>
    </li>
  )
}

export const SavedPromptsSection = () => {
  const prompts = useSettings((state) => state.savedPrompts)
  const edit = useSavedPrompts((state) => state.edit)

  return (
    <div className='flex flex-col gap-3'>
      <div className='flex items-end justify-between gap-4 px-4'>
        <p className='text-xs text-muted-foreground'>
          <Trans>
            Prompts you send often and terminal commands you run often. Type / in the composer for prompts, or use Run
            saved prompt… and Run saved command… in the command palette.
          </Trans>
        </p>
        <Button variant='outline' size='sm' className='shrink-0' onClick={() => edit({ prompt: null })}>
          <PlusIcon data-icon='inline-start' />
          <Trans>Add saved prompt</Trans>
        </Button>
      </div>
      {prompts.length === 0 ? (
        <div className='rounded-lg border border-dashed px-4 py-5 text-center text-xs text-muted-foreground'>
          <Trans>No saved prompts yet. Add one, or choose Save as prompt in the composer’s menu.</Trans>
        </div>
      ) : (
        <ol className='divide-y rounded-lg border bg-card'>
          {prompts.map((prompt, index) => (
            <SavedPromptRow
              key={prompt.id}
              prompt={prompt}
              isFirst={index === 0}
              isLast={index === prompts.length - 1}
            />
          ))}
        </ol>
      )}
    </div>
  )
}
