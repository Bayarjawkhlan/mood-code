import { Trans, useLingui } from '@lingui/react/macro'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectSeparator,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { useEnvironments } from '@/features/environments/store'
import { isConnected, statusLabel } from '@/features/environments/utils'
import { useSettings } from '@/features/settings/store'
import { useWorkspace } from '@/features/workspace/store'
import { localProjects } from '@/features/workspace/utils'
import { useNow } from '@/hooks/use-now'
import { PREVIEW_REFRESH_MS } from '../constants'
import { runBranch } from '../runs'
import type { ScheduleDraft } from '../types'
import { pickFolder, usualWorkspace } from '../utils'
import { EditorField } from './editor-layout'

const NO_FOLDER = 'none'
const CHOOSE_FOLDER = 'choose'
const THIS_MAC = 'local'

type WhereFieldsProps = { draft: ScheduleDraft; onChange: (patch: Partial<ScheduleDraft>) => void }

export const WhereFields = ({ draft, onChange }: WhereFieldsProps) => {
  const { t } = useLingui()
  const projects = useWorkspace((state) => state.projects)
  const environments = useEnvironments((state) => state.environments)
  const branchPrefix = useSettings((state) => state.worktreeBranchPrefix)

  const now = useNow(PREVIEW_REFRESH_MS)

  const { folder, runsOn, workspace } = draft

  const handleFolderChange = async (value: string) => {
    const next = value === NO_FOLDER ? null : value === CHOOSE_FOLDER ? await pickFolder() : value
    if (value === CHOOSE_FOLDER && next === null) return
    onChange({ folder: next, workspace: await usualWorkspace(next) })
  }

  const shortcuts = localProjects(projects).map((project) => ({ path: project.path, label: project.name }))
  const isOtherFolder = folder !== null && !shortcuts.some((option) => option.path === folder)
  const environment = environments.find((candidate) => candidate.id === runsOn)
  const hasRunOn = runsOn !== null || environments.some((candidate) => isConnected(candidate.status))
  const branch = runBranch(branchPrefix, draft.name, new Date(now), '').replace(/-\d{4}-$/, '')
  return (
    <div className='flex flex-col gap-4'>
      <EditorField label={t`Folder`} htmlFor='schedule-folder'>
        <Select value={folder ?? NO_FOLDER} onValueChange={(value) => void handleFolderChange(value)}>
          <SelectTrigger id='schedule-folder' className='w-full min-w-0 text-[13px]'>
            <SelectValue />
          </SelectTrigger>
          <SelectContent position='popper' align='start'>
            <SelectGroup>
              <SelectItem value={NO_FOLDER} className='text-[13px]'>
                <Trans>None (a new scratch folder each run)</Trans>
              </SelectItem>
              {isOtherFolder ? (
                <SelectItem value={folder} title={folder} className='font-mono text-xs'>
                  {folder}
                </SelectItem>
              ) : null}
            </SelectGroup>
            {shortcuts.length > 0 ? (
              <SelectGroup>
                <SelectLabel>
                  <Trans>Projects on this Mac</Trans>
                </SelectLabel>
                {shortcuts.map((option) => (
                  <SelectItem key={option.path} value={option.path} title={option.path} className='text-[13px]'>
                    {option.label}
                  </SelectItem>
                ))}
              </SelectGroup>
            ) : null}
            <SelectSeparator />
            <SelectItem value={CHOOSE_FOLDER} className='text-[13px]'>
              <Trans>Choose folder…</Trans>
            </SelectItem>
          </SelectContent>
        </Select>
      </EditorField>
      {folder !== null && !environment ? (
        <RadioGroup
          value={workspace}
          onValueChange={(value) => onChange({ workspace: value === 'worktree' ? 'worktree' : 'checkout' })}
          aria-label={t`Where each run works`}
          className='flex flex-col gap-2.5'
        >
          <label className='flex items-start gap-2.5 text-[13px]'>
            <RadioGroupItem value='worktree' className='mt-0.5' />
            <span className='flex min-w-0 flex-col gap-0.5'>
              <Trans>A new worktree per run</Trans>
              <span className='text-[12px] text-muted-foreground'>
                <Trans>
                  On its own branch, such as <span className='font-mono'>{branch}</span>. One without changes is removed
                  when the run ends. Needs a Git repository.
                </Trans>
              </span>
            </span>
          </label>
          <label className='flex items-start gap-2.5 text-[13px]'>
            <RadioGroupItem value='checkout' className='mt-0.5' />
            <span className='flex min-w-0 flex-col gap-0.5'>
              <Trans>The project’s own folder</Trans>
              <span className='text-[12px] text-muted-foreground'>
                <Trans>The run sees and changes the same files you work on.</Trans>
              </span>
            </span>
          </label>
        </RadioGroup>
      ) : null}
      {hasRunOn ? (
        <EditorField
          label={t`Run on`}
          htmlFor='schedule-run-on'
          hint={
            <Trans>
              On another machine the folder is copied there for each run and the changed files come back, without a
              worktree or a check command. This Mac still starts every run.
            </Trans>
          }
        >
          <Select
            value={environment ? environment.id : THIS_MAC}
            onValueChange={(value) => onChange({ runsOn: value === THIS_MAC ? null : value })}
          >
            <SelectTrigger id='schedule-run-on' className='w-full min-w-0 text-[13px]'>
              <SelectValue />
            </SelectTrigger>
            <SelectContent position='popper' align='start'>
              <SelectItem value={THIS_MAC} className='text-[13px]'>
                <Trans>This Mac</Trans>
              </SelectItem>
              {environments.map((candidate) => (
                <SelectItem
                  key={candidate.id}
                  value={candidate.id}
                  disabled={candidate.via !== 'ssh'}
                  className='text-[13px]'
                >
                  {candidate.name}
                  <span className='text-muted-foreground'>
                    {' '}
                    · {candidate.via === 'ssh' ? statusLabel(candidate.status) : t`Needs SSH for now`}
                  </span>
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </EditorField>
      ) : null}
    </div>
  )
}
