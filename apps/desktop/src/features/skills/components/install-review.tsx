import { Plural, Trans, useLingui } from '@lingui/react/macro'
import { Badge } from '@/components/ui/badge'
import { Checkbox } from '@/components/ui/checkbox'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import type { InspectedSkill, InspectedSkillFile } from '@/lib/ipc'
import { cn } from '@/lib/utils'
import { FileIcon, TriangleAlertIcon } from 'lucide-react'
import { SkillMarkdown } from './skill-markdown'

const FileRow = ({ file }: { file: InspectedSkillFile }) => {
  const { t } = useLingui()

  return (
    <li className='flex items-center gap-2 py-0.5 text-xs'>
      {file.isFlagged ? (
        <Tooltip>
          <TooltipTrigger asChild>
            <TriangleAlertIcon aria-label={t`Script`} className='size-3.5 shrink-0 text-git-modified' />
          </TooltipTrigger>
          <TooltipContent>
            <Trans>A script or executable file. An agent may run it when it uses this skill.</Trans>
          </TooltipContent>
        </Tooltip>
      ) : (
        <FileIcon className='size-3.5 shrink-0 text-muted-foreground' />
      )}
      <span className={cn('truncate font-mono select-text', file.isFlagged && 'text-git-modified')}>{file.path}</span>
    </li>
  )
}

type InstallReviewProps = {
  skills: ReadonlyArray<InspectedSkill>
  checked: ReadonlySet<string>
  selectedKey: string | null
  onToggle: (key: string, isChecked: boolean) => void
  onSelect: (key: string) => void
}

export const InstallReview = ({ skills, checked, selectedKey, onToggle, onSelect }: InstallReviewProps) => {
  const selected = skills.find((skill) => skill.key === selectedKey) ?? skills[0] ?? null
  const hidden = selected ? selected.fileCount - selected.files.length : 0
  const flagged = selected?.files.filter((file) => file.isFlagged).length ?? 0
  return (
    <div className='grid min-h-0 flex-1 grid-cols-[16rem_1fr] gap-3'>
      <ul className='flex min-h-0 flex-col gap-0.5 overflow-y-auto'>
        {skills.map((skill) => {
          const { fileCount } = skill
          return (
            <li
              key={skill.key}
              className={cn(
                'flex items-start gap-2.5 rounded-md px-2 py-1.5',
                skill.key === selected?.key ? 'bg-accent' : 'hover:bg-accent/50'
              )}
            >
              <Checkbox
                className='mt-0.5'
                aria-label={skill.name}
                checked={checked.has(skill.key)}
                onCheckedChange={(value) => onToggle(skill.key, value === true)}
              />
              <button
                type='button'
                className='flex min-w-0 flex-1 flex-col text-left'
                onClick={() => onSelect(skill.key)}
              >
                <span className='flex min-w-0 items-center gap-1.5'>
                  <span className='truncate text-[13px] font-medium'>{skill.name}</span>
                  {skill.exists ? (
                    <Badge variant='outline' className='h-4 px-1.5 text-[11px] text-git-modified'>
                      <Trans>Installed</Trans>
                    </Badge>
                  ) : null}
                </span>
                <span className='line-clamp-2 text-xs text-muted-foreground'>{skill.description}</span>
                <span className='text-[11px] text-muted-foreground'>
                  <Plural value={fileCount} one='# file' other='# files' />
                </span>
              </button>
            </li>
          )
        })}
      </ul>
      {selected ? (
        <div className='flex min-h-0 flex-col gap-3 overflow-y-auto rounded-md border px-4 py-3'>
          <section className='flex flex-col gap-1'>
            <h3 className='text-xs font-medium text-muted-foreground'>
              <Trans>Files</Trans>
              {flagged > 0 ? (
                <span className='ml-2 text-git-modified'>
                  <Plural value={flagged} one='# script to check' other='# scripts to check' />
                </span>
              ) : null}
            </h3>
            <ul className='flex flex-col'>
              {selected.files.map((file) => (
                <FileRow key={file.path} file={file} />
              ))}
            </ul>
            {hidden > 0 ? (
              <p className='text-xs text-muted-foreground'>
                <Plural value={hidden} one='and # more file' other='and # more files' />
              </p>
            ) : null}
          </section>
          <section className='flex flex-col gap-1 border-t pt-3'>
            <h3 className='text-xs font-medium text-muted-foreground'>SKILL.md</h3>
            <SkillMarkdown text={selected.skillMd} />
          </section>
        </div>
      ) : null}
    </div>
  )
}
