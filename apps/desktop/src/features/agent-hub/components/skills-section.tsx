import { Plural, Trans, useLingui } from '@lingui/react/macro'
import { useEffect, useState } from 'react'
import { Segmented } from '@/components/segmented'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Spinner } from '@/components/ui/spinner'
import { relativeTo } from '@/features/files/paths'
import { DeleteSkillDialog } from '@/features/skills/components/delete-skill-dialog'
import { InstallDialog } from '@/features/skills/components/install-dialog'
import { useSkills } from '@/features/skills/store'
import { sourceName } from '@/features/skills/utils'
import { ipc } from '@/lib/ipc'
import type { Skill } from '@/lib/ipc'
import { cn } from '@/lib/utils'
import { ChevronDownIcon, FileIcon, LinkIcon, PlusIcon } from 'lucide-react'
import { isCopy, skillReaders, skillsInFilter, visibleSkills } from '../filter'
import { isManualOnly, setManualOnly } from '../front-matter'
import { useHub } from '../store'
import type { SkillFilter } from '../types'
import { openHubFile } from '../utils'
import { AgentTags } from './agent-tag'
import { HubEditor } from './hub-editor'
import { ListColumn, NoFileOpen } from './list-column'

const SkillFiles = ({ skill }: { skill: Skill }) => {
  const [files, setFiles] = useState<Array<string> | null>(null)

  useEffect(() => {
    let isCurrent = true
    ipc
      .hubSkillFiles(skill.dir)
      .then((listed) => {
        if (isCurrent) setFiles(listed)
      })
      .catch((error: unknown) => console.error('Could not list the skill files', error))
    return () => {
      isCurrent = false
    }
  }, [skill.dir])

  const count = files?.length ?? 0
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button size='xs' variant='ghost' disabled={files === null}>
          <FileIcon />
          <Plural value={count} one='# file' other='# files' />
        </Button>
      </PopoverTrigger>
      <PopoverContent align='end' className='flex max-h-80 w-72 flex-col gap-0.5 overflow-y-auto p-1'>
        {files?.map((file) => (
          <button
            key={file}
            type='button'
            onClick={() => openHubFile(file)}
            className='truncate rounded-sm px-2 py-1 text-left font-mono text-[12px] text-fg2 hover:bg-raise hover:text-foreground'
          >
            {relativeTo(skill.dir, file)}
          </button>
        ))}
      </PopoverContent>
    </Popover>
  )
}

const SkillMeta = ({ skill }: { skill: Skill }) => {
  const { t } = useLingui()
  const agents = useHub((state) => state.agents?.agents ?? [])
  const draft = useHub((state) => state.draft)
  const isSkillMd = useHub((state) => state.open?.path === skill.file)
  const replaceDraft = useHub((state) => state.replaceDraft)

  const isManual = isManualOnly(draft)
  const readers = skillReaders(skill, agents).map((agent) => agent.id)
  const source = sourceName(skill.source)
  return (
    <>
      <span className='label'>
        <Trans>Linked into</Trans>
      </span>
      {readers.length > 0 ? (
        <AgentTags ids={readers} />
      ) : (
        <span className='text-muted-foreground'>
          <Trans>No agent yet</Trans>
        </span>
      )}
      <span className='font-mono text-[11.5px] text-muted-foreground'>{source}</span>
      <span className='flex-1' />
      <SkillFiles skill={skill} />
      {isSkillMd ? (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button size='xs' variant='ghost' aria-label={t`When agents use this skill`}>
              {isManual ? <Trans>Manual only</Trans> : <Trans>Automatic</Trans>}
              <ChevronDownIcon />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align='end'>
            <DropdownMenuRadioGroup
              value={isManual ? 'manual' : 'automatic'}
              onValueChange={(value) => replaceDraft(setManualOnly(draft, value === 'manual'))}
            >
              <DropdownMenuRadioItem value='automatic'>
                <Trans>Automatic: agents pick it when it fits</Trans>
              </DropdownMenuRadioItem>
              <DropdownMenuRadioItem value='manual'>
                <Trans>Manual only: runs only when you call it</Trans>
              </DropdownMenuRadioItem>
            </DropdownMenuRadioGroup>
          </DropdownMenuContent>
        </DropdownMenu>
      ) : null}
    </>
  )
}

const SkillRow = ({ skill, isOpen }: { skill: Skill; isOpen: boolean }) => (
  <li>
    <button
      type='button'
      aria-current={isOpen ? 'true' : undefined}
      onClick={() => openHubFile(skill.file)}
      title={skill.description}
      className={cn(
        'flex h-8 w-full min-w-0 items-center gap-2 rounded-sm px-2.5 text-left font-mono text-[12.5px] text-fg2 focus-ring hover:bg-raise hover:text-foreground',
        isOpen && 'bg-raise text-foreground'
      )}
    >
      <span className='flex-1 truncate'>{skill.name}</span>
      {skill.manualOnly ? (
        <span className='shrink-0 label'>
          <Trans>manual only</Trans>
        </span>
      ) : null}
      {isCopy(skill) ? (
        <span className='shrink-0 label text-warn'>
          <Trans>copy</Trans>
        </span>
      ) : null}
    </button>
  </li>
)

export const SkillsSection = () => {
  const { t } = useLingui()
  const scan = useSkills((state) => state.scan)
  const isInstallOpen = useSkills((state) => state.isInstallOpen)
  const setInstallOpen = useSkills((state) => state.setInstallOpen)
  const query = useHub((state) => state.query)
  const filter = useHub((state) => state.skillFilter)
  const setFilter = useHub((state) => state.setSkillFilter)
  const agentId = useHub((state) => state.agent)
  const agent = useHub((state) => state.agents?.agents.find((candidate) => candidate.id === agentId) ?? null)
  const openPath = useHub((state) => state.open?.path ?? null)
  const setNewSkillOpen = useHub((state) => state.setNewSkillOpen)

  const [deleting, setDeleting] = useState<Skill | null>(null)

  const skills = scan?.skills ?? []
  const shown = visibleSkills(skills, filter, query, agent)
  const openSkill =
    skills.find((skill) => skill.file === openPath) ??
    skills.find((skill) => openPath !== null && openPath.startsWith(`${skill.dir}/`)) ??
    null
  const count = (id: SkillFilter) => skillsInFilter(skills, id).length
  const allCount = count('all')
  const copiesCount = count('copies')
  const manualCount = count('manual')
  const options = [
    { id: 'all', label: t`All ${allCount}` },
    { id: 'copies', label: t`Copies ${copiesCount}` },
    { id: 'manual', label: t`Manual ${manualCount}` }
  ] as const
  return (
    <div className='flex min-h-0 min-w-0 flex-1'>
      <ListColumn
        placeholder={t`Search ${allCount} skills`}
        top={<Segmented value={filter} options={options} onChange={setFilter} className='w-full *:flex-1' />}
        footer={
          <>
            <Button className='flex-1' onClick={() => setInstallOpen(true)}>
              <LinkIcon />
              <Trans>Install from link</Trans>
            </Button>
            <Button size='icon' variant='secondary' aria-label={t`New skill`} onClick={() => setNewSkillOpen(true)}>
              <PlusIcon />
            </Button>
          </>
        }
      >
        {scan === null ? (
          <div className='flex justify-center py-6'>
            <Spinner />
          </div>
        ) : shown.length === 0 ? (
          <p className='px-4 py-6 text-center text-[12.5px] text-muted-foreground'>
            {skills.length === 0 ? (
              <Trans>No skills yet. Install one from a link, or make a new one.</Trans>
            ) : (
              <Trans>No skills match.</Trans>
            )}
          </p>
        ) : (
          <ul className='flex flex-col gap-0.5 p-2'>
            {shown.map((skill) => (
              <SkillRow key={skill.id} skill={skill} isOpen={skill === openSkill} />
            ))}
          </ul>
        )}
      </ListColumn>
      {openPath !== null && openSkill ? (
        <HubEditor
          meta={<SkillMeta skill={openSkill} />}
          menu={
            <DropdownMenuItem variant='destructive' onSelect={() => setDeleting(openSkill)}>
              <Trans>Delete…</Trans>
            </DropdownMenuItem>
          }
        />
      ) : openPath !== null ? (
        <HubEditor />
      ) : (
        <NoFileOpen />
      )}
      {deleting && scan ? (
        <DeleteSkillDialog
          skill={deleting}
          home={scan.home}
          open
          onOpenChange={(isOpen) => (isOpen ? null : setDeleting(null))}
        />
      ) : null}
      {isInstallOpen ? <InstallDialog onClose={() => setInstallOpen(false)} /> : null}
    </div>
  )
}
