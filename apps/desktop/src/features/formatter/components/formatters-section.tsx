import { Trans, useLingui } from '@lingui/react/macro'
import { useCallback, useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Spinner } from '@/components/ui/spinner'
import { Switch } from '@/components/ui/switch'
import { NOT_ON_REMOTE } from '@/features/environments/constants'
import { SettingsRowFrame } from '@/features/settings/components/settings-card'
import { useSettings } from '@/features/settings/store'
import { useWorkspace } from '@/features/workspace/store'
import { useActiveLocation } from '@/features/workspace/utils'
import { translate } from '@/lib/i18n'
import { ipc } from '@/lib/ipc'
import type { FormattersStatus } from '@/lib/ipc'
import { RotateCcwIcon } from 'lucide-react'
import { FORMATTERS } from '../constants'
import { useFormatter } from '../store'
import { CustomFormatterList } from './custom-formatter-list'
import { FormatterRow } from './formatter-row'

type StatusState =
  | { kind: 'loading' }
  | { kind: 'ready'; status: FormattersStatus }
  | { kind: 'failed'; message: string }

export const FormattersSection = () => {
  const { t } = useLingui()
  const location = useActiveLocation()
  const useProject = useSettings((state) => state.useProjectFormatter)
  const update = useSettings((state) => state.update)
  const changes = useFormatter((state) => state.changes)

  const [state, setState] = useState<StatusState>({ kind: 'loading' })
  const [reload, setReload] = useState(0)

  const isRemote = location?.environmentId !== undefined
  const root = isRemote ? null : (location?.project?.path ?? null)
  useEffect(() => {
    let isCurrent = true
    ipc
      .formattersStatus(root)
      .then((status) => {
        if (isCurrent) setState({ kind: 'ready', status })
      })
      .catch((error: unknown) => {
        if (isCurrent) setState({ kind: 'failed', message: String(error) })
      })
    return () => {
      isCurrent = false
    }
  }, [root, changes, reload])

  const handleChanged = useCallback(() => setReload((value) => value + 1), [])

  const project = isRemote ? null : (location?.project ?? null)
  const message = state.kind === 'failed' ? state.message : ''
  const found = state.kind === 'ready' ? state.status.project : []
  const projectName = project?.name ?? ''
  const foundNames = found.map((item) => item.name).join(t` and `)
  const projectDescription = isRemote
    ? translate(NOT_ON_REMOTE)
    : project === null
      ? t`A project’s Prettier or Biome in node_modules wins over everything else. Open a project to see what it has.`
      : found.length > 0
        ? t`${projectName} has its own ${foundNames}, used for the files it formats.`
        : t`${projectName} has no Prettier or Biome of its own, so the formatters below are used.`

  return (
    <div className='flex flex-col gap-8'>
      <div className='divide-y rounded-lg border bg-card'>
        <SettingsRowFrame
          id='use-project-formatter'
          title={t`Project’s own formatter`}
          description={projectDescription}
        >
          <Switch
            id='use-project-formatter'
            aria-describedby='use-project-formatter-description'
            checked={useProject}
            onCheckedChange={(checked) => update({ useProjectFormatter: checked })}
          />
        </SettingsRowFrame>
      </div>

      <div className='flex flex-col gap-3'>
        <div className='flex flex-col gap-0.5 px-4'>
          <h3 className='text-[13px] font-medium text-foreground'>
            <Trans>Built-in formatters</Trans>
          </h3>
          <p className='text-xs text-muted-foreground'>
            <Trans>
              One per language. Ruff, clang-format, shfmt and google-java-format download into Mood Code’s own folder;
              the others come with their language’s toolchain. A switched-off formatter is skipped.
            </Trans>
          </p>
        </div>
        {state.kind === 'ready' ? (
          <div className='divide-y rounded-lg border bg-card'>
            {state.status.tools.map((status) => (
              <FormatterRow key={status.tool} status={status} onChanged={handleChanged} />
            ))}
          </div>
        ) : (
          <div className='flex items-center justify-center gap-2 rounded-lg border bg-card px-4 py-6 text-xs text-muted-foreground'>
            {state.kind === 'loading' ? <Spinner className='size-4' /> : null}
            {state.kind === 'loading' ? t`Looking for formatters…` : t`Could not check formatters: ${message}`}
          </div>
        )}
      </div>

      <CustomFormatterList />

      <DeclinedPrompts />
    </div>
  )
}

const DeclinedPrompts = () => {
  const { t } = useLingui()
  const declined = useFormatter((state) => state.declined)
  const resetDeclined = useFormatter((state) => state.resetDeclined)
  const projects = useWorkspace((state) => state.projects)

  const entries = Object.entries(declined).filter(([, tools]) => tools.length > 0)
  return (
    <div className='flex flex-col gap-3'>
      <div className='flex flex-col gap-0.5 px-4'>
        <h3 className='text-[13px] font-medium text-foreground'>
          <Trans>Install prompts you turned off</Trans>
        </h3>
        <p className='text-xs text-muted-foreground'>
          <Trans>“Not now” on a missing formatter stops asking in that project. Reset to be asked again.</Trans>
        </p>
      </div>
      {entries.length === 0 ? (
        <div className='rounded-lg border border-dashed px-4 py-5 text-center text-xs text-muted-foreground'>
          <Trans>None. Mood Code asks again whenever a formatter is missing.</Trans>
        </div>
      ) : (
        <div className='divide-y rounded-lg border bg-card'>
          {entries.map(([projectId, tools]) => (
            <div key={projectId} className='flex items-center gap-4 px-4 py-2.5'>
              <div className='flex min-w-0 flex-1 flex-col gap-0.5'>
                <span className='truncate text-[13px] text-foreground'>
                  {projects.find((project) => project.id === projectId)?.name ?? t`Removed project`}
                </span>
                <span className='truncate text-xs text-muted-foreground'>
                  {tools.map((tool) => FORMATTERS[tool].name).join(', ')}
                </span>
              </div>
              <Button variant='ghost' size='sm' onClick={() => resetDeclined(projectId, null)}>
                <RotateCcwIcon data-icon='inline-start' />
                <Trans>Reset</Trans>
              </Button>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
