import { Plural, Trans } from '@lingui/react/macro'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { useTranslate } from '@/lib/i18n'
import type { SkillFolder } from '@/lib/ipc'
import { cn } from '@/lib/utils'
import { ChevronDownIcon, ChevronRightIcon, FolderIcon } from 'lucide-react'
import { AGENT_LABELS } from '../constants'
import { shortPath } from '../filter'
import { sourceName } from '../utils'

type FolderRowProps = { folder: SkillFolder; home: string }

const FolderRow = ({ folder, home }: FolderRowProps) => {
  const translate = useTranslate()

  const { count, skipped } = folder
  return (
    <li className='flex items-start gap-2 rounded-md px-2 py-1.5'>
      <FolderIcon className='mt-0.5 size-3.5 shrink-0 text-muted-foreground' />
      <div className='flex min-w-0 flex-1 flex-col'>
        <span className='truncate font-mono text-xs select-text' title={folder.path}>
          {shortPath(folder.path, home)}
        </span>
        <span className='truncate text-xs text-muted-foreground'>
          {sourceName(folder.source)} · {translate(AGENT_LABELS[folder.agent])}
        </span>
      </div>
      {folder.exists ? (
        <span className='flex shrink-0 flex-col items-end text-xs'>
          <span className='tabular-nums'>
            <Plural value={count} one='# skill' other='# skills' />
          </span>
          {skipped > 0 ? (
            <span className='text-git-modified tabular-nums'>
              <Plural value={skipped} one='# skipped' other='# skipped' />
            </span>
          ) : null}
        </span>
      ) : null}
    </li>
  )
}

type SkillFoldersPopoverProps = { folders: ReadonlyArray<SkillFolder>; home: string }

export const SkillFoldersPopover = ({ folders, home }: SkillFoldersPopoverProps) => {
  const [isMissingOpen, setMissingOpen] = useState(false)

  const found = folders.filter((folder) => folder.exists)
  const missing = folders.filter((folder) => !folder.exists)
  const count = found.length
  const missingCount = missing.length
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button variant='ghost' size='sm' className='text-muted-foreground'>
          <Plural value={count} one='# folder' other='# folders' />
          <ChevronDownIcon data-icon='inline-end' />
        </Button>
      </PopoverTrigger>
      <PopoverContent align='start' className='w-[28rem] p-1'>
        <p className='px-2 pt-1.5 pb-1 text-xs font-medium text-muted-foreground'>
          <Trans>Skill folders</Trans>
        </p>
        <ul className='flex max-h-96 flex-col overflow-y-auto'>
          {found.map((folder) => (
            <FolderRow key={folder.path} folder={folder} home={home} />
          ))}
          {missingCount > 0 ? (
            <Collapsible open={isMissingOpen} onOpenChange={setMissingOpen} asChild>
              <li className='flex flex-col'>
                <CollapsibleTrigger className='flex items-center gap-1 rounded-md px-2 py-1.5 text-xs text-muted-foreground hover:bg-accent'>
                  <ChevronRightIcon className={cn('size-3.5 transition-transform', isMissingOpen && 'rotate-90')} />
                  <Trans>Not found ({missingCount})</Trans>
                </CollapsibleTrigger>
                <CollapsibleContent asChild>
                  <ul className='flex flex-col opacity-70'>
                    {missing.map((folder) => (
                      <FolderRow key={folder.path} folder={folder} home={home} />
                    ))}
                  </ul>
                </CollapsibleContent>
              </li>
            </Collapsible>
          ) : null}
        </ul>
      </PopoverContent>
    </Popover>
  )
}
