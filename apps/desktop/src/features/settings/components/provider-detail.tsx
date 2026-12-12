import { t } from '@lingui/core/macro'
import { Plural, Trans, useLingui } from '@lingui/react/macro'
import { open } from '@tauri-apps/plugin-dialog'
import { useState } from 'react'
import { toast } from 'sonner'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle
} from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import { checkCliUpdates, skipCliUpdate } from '@/features/models/cli-updates'
import { SignInCommand } from '@/features/models/components/sign-in-command'
import { signInInTerminal, useProviders } from '@/features/models/store'
import type { InstanceUsage } from '@/features/models/types'
import {
  errorMessage,
  formatAge,
  formatArgs,
  installMethodLine,
  parseArgs,
  providerLabel,
  statusLine
} from '@/features/models/utils'
import { IconTooltip } from '@/features/shortcuts/components/icon-button'
import { AgentLogo } from '@/features/threads/components/agent-logo'
import { threadChoice } from '@/features/threads/utils'
import { useWorkspace } from '@/features/workspace/store'
import type { ProviderInstance, ProviderInstanceDraft, ProviderInstanceStatus } from '@/lib/ipc'
import { cn } from '@/lib/utils'
import {
  ArrowUpCircleIcon,
  FolderOpenIcon,
  LogInIcon,
  RefreshCwIcon,
  SquareTerminalIcon,
  Trash2Icon
} from 'lucide-react'
import { joinCommand, splitCommand } from '../command-line'
import { CliUpdateDialog } from './cli-update-dialog'
import { ColorSwatches } from './color-swatches'
import { CommitInput } from './commit-input'
import { CustomAgentIconPicker } from './custom-agent-icon-picker'
import { DetailSection } from './detail-section'
import { OllamaContextNote, ollamaDescription } from './ollama-setup'
import { ProviderEnv } from './provider-env'
import { ProviderModels } from './provider-models'
import { SettingsRowFrame } from './settings-card'
import { StatusDot } from './status-dot'
import { UsageMeter } from './usage-meter'

type ProviderDetailProps = {
  instance: ProviderInstance
  status: ProviderInstanceStatus | undefined
  now: number
  onDeleted: () => void
}

const usageNotice = (instance: ProviderInstance, usage: InstanceUsage, now: number) => {
  const age = usage.fetchedAt === null ? null : formatAge(usage.fetchedAt, now)
  const showing = age === null ? t`No earlier values to show.` : t`Showing values from ${age}.`
  switch (usage.status) {
    case 'fresh':
    case 'notSignedIn':
      return null
    case 'stale':
      return age === null ? t`Usage has not been read yet.` : `${t`Could not refresh.`} ${showing}`
    case 'tokenExpired':
      return `${t`The saved sign-in has expired; running a prompt with this instance renews it.`} ${showing}`
    case 'keychainDenied':
      return instance.kind === 'claude'
        ? `${t`macOS did not let Mood Code read the Claude sign-in from the keychain. Choose Always Allow when it asks on the next refresh.`} ${showing}`
        : `${t`The sign-in could not be read.`} ${showing}`
  }
}

export const ProviderDetail = ({ instance, status, now, onDeleted }: ProviderDetailProps) => {
  const { t } = useLingui()
  const kindInfo = useProviders((state) => state.kinds.find((info) => info.kind === instance.kind))
  const isCustom = instance.kind === 'custom'
  const isOllama = instance.kind === 'ollama'
  const isLastOfKind = useProviders(
    (state) => !isCustom && state.instances.filter((candidate) => candidate.kind === instance.kind).length <= 1
  )
  const usage = useProviders((state) => state.usage[instance.id])
  const isUsageLoading = useProviders((state) => state.usageLoading[instance.id] === true)
  const isDetecting = useProviders((state) => state.detecting)
  const update = useProviders((state) => state.update)
  const detect = useProviders((state) => state.detect)
  const refreshUsage = useProviders((state) => state.refreshUsage)
  const remove = useProviders((state) => state.remove)
  const threadCount = useWorkspace(
    (state) => state.threads.filter((thread) => threadChoice(thread).instanceId === instance.id).length
  )

  const [isDeleting, setIsDeleting] = useState(false)
  const [isUpdating, setIsUpdating] = useState(false)

  const save = async (patch: Partial<ProviderInstanceDraft>) => {
    try {
      await update(instance.id, patch)
    } catch (error) {
      toast.error(t`Could not save`, { description: errorMessage(error) })
      throw error
    }
  }

  const handleCommand = async (value: string) => {
    const [program, ...args] = splitCommand(value.trim()) ?? []
    if (!program) {
      toast.error(t`Write the command that starts the agent; close any open quote.`)
      return
    }
    await save({ binaryPath: program, launchArgs: args })
  }

  const handleRefresh = async () => {
    try {
      await checkCliUpdates([instance.id], 0)
      await detect([instance.id])
      await refreshUsage(instance.id)
    } catch (error) {
      toast.error(t`Could not check ${instance.displayName}`, { description: errorMessage(error) })
    }
  }

  const handlePickFolder = async () => {
    const dir = await open({ directory: true, title: t`Choose a config folder for ${instance.displayName}` })
    if (typeof dir === 'string') await save({ configDir: dir }).catch(() => undefined)
  }

  const handleDelete = async () => {
    try {
      await remove(instance.id)
      toast(t`Deleted ${instance.displayName}`, { description: t`Its config folder stays on disk.` })
      onDeleted()
    } catch (error) {
      toast.error(t`Could not delete ${instance.displayName}`, { description: errorMessage(error) })
    }
  }

  const capabilities = kindInfo?.capabilities
  const kindLabel = kindInfo?.label ?? providerLabel(instance.kind)
  const signInCommand = status?.state === 'notSignedIn' ? status.signInCommand : null
  const ollama = status?.ollama ?? null
  const cliUpdate = status?.update ?? null
  const binary = status?.binary ?? null
  const version = status?.version ?? ''
  const latest = cliUpdate?.latest ?? ''
  const notice = usage && status?.signedIn && !isUsageLoading ? usageNotice(instance, usage, now) : null
  const id = (name: string) => `provider-${name}`
  return (
    <div className='flex min-h-0 min-w-0 flex-col'>
      <header className='flex min-h-9 shrink-0 items-center gap-2.5'>
        <StatusDot state={status?.state} className='size-2' />
        <AgentLogo agent={instance.kind} icon={instance.icon} className='size-4' />
        <h3 className='truncate text-[17px] font-semibold text-foreground'>{instance.displayName}</h3>
        <span className='truncate font-mono text-xs text-muted-foreground'>
          {kindLabel}
          {status?.version ? ` · v${status.version}` : ''}
        </span>
        <span className='ml-auto shrink-0 font-mono text-[11.5px] text-muted-foreground tabular-nums'>
          {isDetecting ? t`Checking…` : status ? t`Checked ${formatAge(status.checkedAt, now)}` : null}
        </span>
        <IconTooltip label={t`Check the version and sign-in again`} side='top'>
          <Button
            variant='ghost'
            size='icon-sm'
            aria-label={t`Check again`}
            disabled={isDetecting}
            onClick={() => void handleRefresh()}
            className='text-muted-foreground'
          >
            <RefreshCwIcon className={cn(isDetecting && 'animate-spin')} />
          </Button>
        </IconTooltip>
      </header>

      <div className='flex min-h-0 flex-col gap-7 pt-5'>
        <DetailSection title={t`Status`}>
          <SettingsRowFrame
            id={id('status')}
            title={statusLine(status)}
            description={
              status && ollama
                ? ollamaDescription(status, ollama)
                : status?.state === 'authenticated'
                  ? [status.email, status.binary].filter((part) => part !== null).join(' · ')
                  : status?.state === 'notInstalled'
                    ? t`${kindInfo?.program ?? instance.kind} was not found. Install it in a terminal, then check again.`
                    : status?.state === 'notSignedIn'
                      ? t`Sign in with the CLI’s own login, in a terminal tab.`
                      : status?.state === 'disabled'
                        ? t`Turned off: it is hidden from the model picker and cannot start threads.`
                        : t`Checking…`
            }
          >
            <span className='flex items-center gap-2'>
              <StatusDot state={status?.state} className='size-2' />
              {signInCommand ? (
                <Button variant='outline' size='sm' onClick={() => signInInTerminal(instance, signInCommand)}>
                  {isOllama ? <SquareTerminalIcon data-icon='inline-start' /> : <LogInIcon data-icon='inline-start' />}
                  {isOllama ? <Trans>Run in a terminal</Trans> : <Trans>Sign in</Trans>}
                </Button>
              ) : null}
            </span>
          </SettingsRowFrame>
          {status?.state === 'notInstalled' ? (
            <div className='px-4 py-3'>
              <SignInCommand command={status.installHint} />
            </div>
          ) : null}
          {signInCommand ? (
            <div className='px-4 py-3'>
              <SignInCommand command={signInCommand} />
            </div>
          ) : null}
          {ollama && status?.state !== 'disabled' ? (
            <OllamaContextNote ollama={ollama} className='px-4 py-2.5' />
          ) : null}
          {cliUpdate ? (
            <SettingsRowFrame
              id={id('update')}
              title={cliUpdate.skipped ? t`Version ${latest} skipped` : t`Update available: ${version} → ${latest}`}
              description={installMethodLine(cliUpdate.method)}
            >
              <span className='flex items-center gap-2'>
                {cliUpdate.skipped ? (
                  <Button variant='ghost' size='sm' onClick={() => void skipCliUpdate(instance, null)}>
                    <Trans>Show again</Trans>
                  </Button>
                ) : (
                  <Button variant='ghost' size='sm' onClick={() => void skipCliUpdate(instance, latest)}>
                    <Trans>Skip this version</Trans>
                  </Button>
                )}
                <Button
                  id={id('update')}
                  variant={cliUpdate.skipped ? 'outline' : 'default'}
                  size='sm'
                  onClick={() => setIsUpdating(true)}
                >
                  <ArrowUpCircleIcon data-icon='inline-start' />
                  <Trans>Update</Trans>
                </Button>
              </span>
            </SettingsRowFrame>
          ) : null}
        </DetailSection>

        <DetailSection title={t`Identity`}>
          <SettingsRowFrame
            id={id('name')}
            title={t`Display name`}
            description={t`Shown in the model picker and threads.`}
          >
            <CommitInput
              id={id('name')}
              value={instance.displayName}
              className='w-56'
              onCommit={(displayName) => save({ displayName })}
            />
          </SettingsRowFrame>
          {isCustom ? (
            <SettingsRowFrame id={id('icon')} title={t`Icon`} description={t`Shown wherever this agent appears.`}>
              <CustomAgentIconPicker
                value={instance.icon ?? 'bot'}
                onChange={(icon) => void save({ icon }).catch(() => undefined)}
              />
            </SettingsRowFrame>
          ) : null}
          <SettingsRowFrame
            id={id('color')}
            title={t`Colour`}
            description={t`Tells two instances of one provider apart.`}
          >
            <ColorSwatches
              value={instance.color}
              label={t`Colour`}
              onChange={(color) => void save({ color }).catch(() => undefined)}
            />
          </SettingsRowFrame>
        </DetailSection>

        {capabilities?.usage ? (
          <DetailSection title={t`Usage`}>
            <SettingsRowFrame
              id={id('usage')}
              title={t`Read usage limits`}
              description={t`Reads the 5-hour and weekly limits of this sign-in for the usage meters.`}
            >
              <Switch
                id={id('usage')}
                checked={instance.usageAccess}
                onCheckedChange={(usageAccess) => void save({ usageAccess }).catch(() => undefined)}
              />
            </SettingsRowFrame>
            {instance.usageAccess && status?.signedIn ? (
              <>
                {notice ? <p className='px-4 py-2.5 text-xs leading-5 text-muted-foreground'>{notice}</p> : null}
                {(usage?.windows ?? []).map((limit) => (
                  <UsageMeter
                    key={
                      limit.kind === 'weeklyModel' || limit.kind === 'other'
                        ? `${limit.kind}:${limit.label}`
                        : limit.kind
                    }
                    limit={limit}
                    provider={instance.kind}
                    now={now}
                  />
                ))}
                {usage?.windows.length ? null : (
                  <p className='px-4 py-3 text-xs text-muted-foreground'>
                    {usage?.status === 'fresh'
                      ? t`This sign-in reports no usage limits.`
                      : isUsageLoading || !usage
                        ? t`Reading usage…`
                        : t`No usage read yet.`}
                  </p>
                )}
              </>
            ) : null}
          </DetailSection>
        ) : null}

        <DetailSection title={t`Runtime`}>
          {isCustom ? (
            <SettingsRowFrame
              id={id('command')}
              title={t`Launch command`}
              description={
                status?.binary
                  ? t`Found at ${status.binary}`
                  : t`Starts the agent in ACP mode. Quote a path or argument that has spaces.`
              }
            >
              <CommitInput
                id={id('command')}
                value={joinCommand([instance.binaryPath ?? '', ...instance.launchArgs])}
                className='w-64 font-mono'
                onCommit={handleCommand}
              />
            </SettingsRowFrame>
          ) : (
            <>
              {isOllama ? (
                <SettingsRowFrame
                  id={id('server')}
                  title={t`Server address`}
                  description={t`Where Ollama listens. Empty uses http://localhost:11434.`}
                >
                  <CommitInput
                    id={id('server')}
                    value={instance.baseUrl ?? ''}
                    placeholder='http://localhost:11434'
                    className='w-64 font-mono'
                    onCommit={(value) => save({ baseUrl: value.trim() === '' ? null : value.trim() })}
                  />
                </SettingsRowFrame>
              ) : null}
              <SettingsRowFrame
                id={id('binary')}
                title={t`Binary path`}
                description={
                  status?.binary
                    ? t`Found at ${status.binary}`
                    : isOllama
                      ? t`Ollama threads run in Claude Code. Empty runs claude from PATH.`
                      : t`Empty runs ${kindInfo?.program ?? ''} from PATH.`
                }
              >
                <CommitInput
                  id={id('binary')}
                  value={instance.binaryPath ?? ''}
                  placeholder={kindInfo?.program}
                  className='w-64 font-mono'
                  onCommit={(value) => save({ binaryPath: value.trim() === '' ? null : value })}
                />
              </SettingsRowFrame>
              <SettingsRowFrame
                id={id('config')}
                title={t`Config folder`}
                description={
                  <>
                    {kindInfo?.configEnv ? (
                      <>
                        <Trans>
                          Sets <code className='font-mono'>{kindInfo.configEnv}</code>.
                        </Trans>{' '}
                      </>
                    ) : null}
                    {kindInfo?.defaultConfigDir ? (
                      <Trans>Empty uses the CLI’s default ({kindInfo.defaultConfigDir}).</Trans>
                    ) : (
                      <Trans>Empty uses the CLI’s default.</Trans>
                    )}
                  </>
                }
              >
                <span className='flex items-center gap-1'>
                  <CommitInput
                    id={id('config')}
                    value={instance.configDir ?? ''}
                    placeholder={t`Default`}
                    className='w-56 font-mono'
                    onCommit={(value) => save({ configDir: value.trim() === '' ? null : value })}
                  />
                  <IconTooltip label={t`Choose a folder`}>
                    <Button
                      variant='ghost'
                      size='icon-sm'
                      aria-label={t`Choose a folder`}
                      onClick={() => void handlePickFolder()}
                      className='text-muted-foreground'
                    >
                      <FolderOpenIcon />
                    </Button>
                  </IconTooltip>
                </span>
              </SettingsRowFrame>
              <SettingsRowFrame
                id={id('args')}
                title={t`Launch arguments`}
                description={t`Added after the program on every run. Quote an argument that has spaces.`}
              >
                <CommitInput
                  id={id('args')}
                  value={formatArgs(instance.launchArgs)}
                  placeholder='--flag value'
                  className='w-64 font-mono'
                  onCommit={(value) => save({ launchArgs: parseArgs(value) })}
                />
              </SettingsRowFrame>
            </>
          )}
        </DetailSection>

        <ProviderEnv key={instance.id} instance={instance} />

        <ProviderModels instance={instance} status={status} capabilities={capabilities ?? null} />

        <DetailSection title={t`Danger zone`}>
          <SettingsRowFrame
            id={id('delete')}
            title={t`Delete instance`}
            description={
              isLastOfKind
                ? t`${kindLabel} needs at least one instance. Turn it off instead.`
                : t`Removes it from Mood Code; its config folder stays on disk.`
            }
          >
            <Button
              id={id('delete')}
              variant='outline'
              size='sm'
              disabled={isLastOfKind}
              onClick={() => setIsDeleting(true)}
              className='text-destructive'
            >
              <Trash2Icon data-icon='inline-start' />
              <Trans>Delete</Trans>
            </Button>
          </SettingsRowFrame>
        </DetailSection>
      </div>

      {isUpdating && cliUpdate && binary ? (
        <CliUpdateDialog instance={instance} update={cliUpdate} binary={binary} onClose={() => setIsUpdating(false)} />
      ) : null}

      <AlertDialog open={isDeleting} onOpenChange={setIsDeleting}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              <Trans>Delete {instance.displayName}?</Trans>
            </AlertDialogTitle>
            <AlertDialogDescription>
              <Trans>
                Its settings, models and secret variables are removed from Mood Code. The config folder stays on disk.
              </Trans>
              {threadCount > 0 ? (
                <>
                  {' '}
                  <Plural
                    value={threadCount}
                    one={`# thread uses it; they continue on the default ${kindLabel} instance.`}
                    other={`# threads use it; they continue on the default ${kindLabel} instance.`}
                  />
                </>
              ) : null}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>
              <Trans>Cancel</Trans>
            </AlertDialogCancel>
            <AlertDialogAction variant='destructive' onClick={() => void handleDelete()}>
              <Trans>Delete</Trans>
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
