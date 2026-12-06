import { open } from '@tauri-apps/plugin-dialog'
import { FolderOpenIcon, LogInIcon, RefreshCwIcon, Trash2Icon } from 'lucide-react'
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
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { SignInCommand } from '@/features/models/components/sign-in-command'
import { signInInTerminal, useProviders } from '@/features/models/store'
import type { InstanceUsage } from '@/features/models/types'
import { errorMessage, formatAge, formatArgs, parseArgs, providerLabel, statusLine } from '@/features/models/utils'
import { AgentLogo } from '@/features/sessions/components/agent-logo'
import { sessionChoice } from '@/features/sessions/utils'
import { useWorkspace } from '@/features/workspace/store'
import type { ProviderInstance, ProviderInstanceDraft, ProviderInstanceStatus } from '@/lib/ipc'
import { cn } from '@/lib/utils'

import { ColorSwatches } from './color-swatches'
import { CommitInput } from './commit-input'
import { DetailSection } from './detail-section'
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
  const showing = age === null ? 'No earlier values to show.' : `Showing values from ${age}.`
  switch (usage.status) {
    case 'fresh':
    case 'notSignedIn':
      return null
    case 'stale':
      return age === null ? 'Usage has not been read yet.' : `Could not refresh. ${showing}`
    case 'tokenExpired':
      return `The saved sign-in has expired; running a prompt with this instance renews it. ${showing}`
    case 'keychainDenied':
      return instance.kind === 'claude'
        ? `macOS did not let Mood Code read the Claude sign-in from the keychain. Choose Always Allow when it asks on the next refresh. ${showing}`
        : `The sign-in could not be read. ${showing}`
  }
}

export const ProviderDetail = ({ instance, status, now, onDeleted }: ProviderDetailProps) => {
  const kindInfo = useProviders((state) => state.kinds.find((info) => info.kind === instance.kind))
  const isLastOfKind = useProviders(
    (state) => state.instances.filter((candidate) => candidate.kind === instance.kind).length <= 1
  )
  const usage = useProviders((state) => state.usage[instance.id])
  const isUsageLoading = useProviders((state) => state.usageLoading[instance.id] === true)
  const isDetecting = useProviders((state) => state.detecting)
  const update = useProviders((state) => state.update)
  const detect = useProviders((state) => state.detect)
  const refreshUsage = useProviders((state) => state.refreshUsage)
  const remove = useProviders((state) => state.remove)
  const sessionCount = useWorkspace(
    (state) => state.sessions.filter((session) => sessionChoice(session).instanceId === instance.id).length
  )

  const [isDeleting, setIsDeleting] = useState(false)

  const save = async (patch: Partial<ProviderInstanceDraft>) => {
    try {
      await update(instance.id, patch)
    } catch (error) {
      toast.error('Could not save', { description: errorMessage(error) })
      throw error
    }
  }

  const handleRefresh = async () => {
    try {
      await detect([instance.id])
      await refreshUsage(instance.id)
    } catch (error) {
      toast.error(`Could not check ${instance.displayName}`, { description: errorMessage(error) })
    }
  }

  const handlePickFolder = async () => {
    const dir = await open({ directory: true, title: `Choose a config folder for ${instance.displayName}` })
    if (typeof dir === 'string') await save({ configDir: dir }).catch(() => undefined)
  }

  const handleDelete = async () => {
    try {
      await remove(instance.id)
      toast(`Deleted ${instance.displayName}`, { description: 'Its config folder stays on disk.' })
      onDeleted()
    } catch (error) {
      toast.error(`Could not delete ${instance.displayName}`, { description: errorMessage(error) })
    }
  }

  const capabilities = kindInfo?.capabilities
  const kindLabel = kindInfo?.label ?? providerLabel(instance.kind)
  const signInCommand = status?.state === 'notSignedIn' ? status.signInCommand : null
  const notice = usage && status?.signedIn && !isUsageLoading ? usageNotice(instance, usage, now) : null
  const id = (name: string) => `provider-${name}`
  return (
    <div className="flex min-h-0 min-w-0 flex-col">
      <header className="flex h-11 shrink-0 items-center gap-2.5 border-b pr-2 pl-4">
        <AgentLogo agent={instance.kind} className="size-4" />
        <h3 className="truncate text-[13px] font-medium text-foreground">{instance.displayName}</h3>
        <span className="truncate text-xs text-muted-foreground">
          {kindLabel}
          {status?.version ? ` · v${status.version}` : ''}
        </span>
        <span className="ml-auto shrink-0 text-xs text-muted-foreground tabular-nums">
          {isDetecting ? 'Checking…' : status ? `Checked ${formatAge(status.checkedAt, now)}` : null}
        </span>
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label="Check again"
              disabled={isDetecting}
              onClick={() => void handleRefresh()}
              className="text-muted-foreground"
            >
              <RefreshCwIcon className={cn(isDetecting && 'animate-spin')} />
            </Button>
          </TooltipTrigger>
          <TooltipContent side="top">Check the version and sign-in again</TooltipContent>
        </Tooltip>
      </header>

      <div className="flex min-h-0 flex-col gap-6 overflow-y-auto p-4">
        <DetailSection title="Status">
          <SettingsRowFrame
            id={id('status')}
            title={statusLine(status)}
            description={
              status?.state === 'authenticated'
                ? [status.email, status.binary].filter((part) => part !== null).join(' · ')
                : status?.state === 'notInstalled'
                  ? `${kindInfo?.program ?? instance.kind} was not found. Install it in a terminal, then check again.`
                  : status?.state === 'notSignedIn'
                    ? 'Sign in with the CLI’s own login, in a terminal tab.'
                    : status?.state === 'disabled'
                      ? 'Turned off: it is hidden from the model picker and cannot start sessions.'
                      : 'Checking…'
            }
          >
            <span className="flex items-center gap-2">
              <StatusDot state={status?.state} className="size-2" />
              {signInCommand ? (
                <Button variant="outline" size="sm" onClick={() => signInInTerminal(instance, signInCommand)}>
                  <LogInIcon data-icon="inline-start" />
                  Sign in
                </Button>
              ) : null}
            </span>
          </SettingsRowFrame>
          {status?.state === 'notInstalled' ? (
            <div className="px-4 py-3">
              <SignInCommand command={status.installHint} />
            </div>
          ) : null}
          {signInCommand ? (
            <div className="px-4 py-3">
              <SignInCommand command={signInCommand} />
            </div>
          ) : null}
        </DetailSection>

        <DetailSection title="Identity">
          <SettingsRowFrame id={id('name')} title="Display name" description="Shown in the model picker and sessions.">
            <CommitInput
              id={id('name')}
              value={instance.displayName}
              className="w-56"
              onCommit={(displayName) => save({ displayName })}
            />
          </SettingsRowFrame>
          <SettingsRowFrame id={id('color')} title="Colour" description="Tells two instances of one provider apart.">
            <ColorSwatches
              value={instance.color}
              label="Colour"
              onChange={(color) => void save({ color }).catch(() => undefined)}
            />
          </SettingsRowFrame>
        </DetailSection>

        {capabilities?.usage ? (
          <DetailSection title="Usage">
            <SettingsRowFrame
              id={id('usage')}
              title="Read usage limits"
              description="Reads the session and weekly limits of this sign-in for the usage meters."
            >
              <Switch
                id={id('usage')}
                checked={instance.usageAccess}
                onCheckedChange={(usageAccess) => void save({ usageAccess }).catch(() => undefined)}
              />
            </SettingsRowFrame>
            {instance.usageAccess && status?.signedIn ? (
              <>
                {notice ? <p className="px-4 py-2.5 text-xs leading-5 text-muted-foreground">{notice}</p> : null}
                {(usage?.windows ?? []).map((limit) => (
                  <UsageMeter
                    key={
                      limit.kind === 'weeklyModel' || limit.kind === 'other' ? `${limit.kind}:${limit.label}` : limit.kind
                    }
                    limit={limit}
                    provider={instance.kind}
                    now={now}
                  />
                ))}
                {usage?.windows.length ? null : (
                  <p className="px-4 py-3 text-xs text-muted-foreground">
                    {usage?.status === 'fresh'
                      ? 'This sign-in reports no usage limits.'
                      : isUsageLoading || !usage
                        ? 'Reading usage…'
                        : 'No usage read yet.'}
                  </p>
                )}
              </>
            ) : null}
          </DetailSection>
        ) : null}

        <DetailSection title="Runtime">
          <SettingsRowFrame
            id={id('binary')}
            title="Binary path"
            description={
              status?.binary ? `Found at ${status.binary}` : `Empty runs ${kindInfo?.program ?? ''} from PATH.`
            }
          >
            <CommitInput
              id={id('binary')}
              value={instance.binaryPath ?? ''}
              placeholder={kindInfo?.program}
              className="w-64 font-mono"
              onCommit={(value) => save({ binaryPath: value.trim() === '' ? null : value })}
            />
          </SettingsRowFrame>
          <SettingsRowFrame
            id={id('config')}
            title="Config folder"
            description={
              <>
                {kindInfo?.configEnv ? (
                  <>
                    Sets <code className="font-mono">{kindInfo.configEnv}</code>.{' '}
                  </>
                ) : null}
                Empty uses the CLI’s default{kindInfo?.defaultConfigDir ? ` (${kindInfo.defaultConfigDir})` : ''}.
              </>
            }
          >
            <span className="flex items-center gap-1">
              <CommitInput
                id={id('config')}
                value={instance.configDir ?? ''}
                placeholder="Default"
                className="w-56 font-mono"
                onCommit={(value) => save({ configDir: value.trim() === '' ? null : value })}
              />
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label="Choose a folder"
                onClick={() => void handlePickFolder()}
                className="text-muted-foreground"
              >
                <FolderOpenIcon />
              </Button>
            </span>
          </SettingsRowFrame>
          <SettingsRowFrame
            id={id('args')}
            title="Launch arguments"
            description="Added after the program on every run. Quote an argument that has spaces."
          >
            <CommitInput
              id={id('args')}
              value={formatArgs(instance.launchArgs)}
              placeholder="--flag value"
              className="w-64 font-mono"
              onCommit={(value) => save({ launchArgs: parseArgs(value) })}
            />
          </SettingsRowFrame>
        </DetailSection>

        <ProviderEnv key={JSON.stringify(instance.env)} instance={instance} />

        <ProviderModels instance={instance} status={status} capabilities={capabilities ?? null} />

        <DetailSection title="Danger zone">
          <SettingsRowFrame
            id={id('delete')}
            title="Delete instance"
            description={
              isLastOfKind
                ? `${kindLabel} needs at least one instance. Turn it off instead.`
                : 'Removes it from Mood Code; its config folder stays on disk.'
            }
          >
            <Button
              id={id('delete')}
              variant="outline"
              size="sm"
              disabled={isLastOfKind}
              onClick={() => setIsDeleting(true)}
              className="text-destructive"
            >
              <Trash2Icon data-icon="inline-start" />
              Delete
            </Button>
          </SettingsRowFrame>
        </DetailSection>
      </div>

      <AlertDialog open={isDeleting} onOpenChange={setIsDeleting}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete {instance.displayName}?</AlertDialogTitle>
            <AlertDialogDescription>
              Its settings, models and secret variables are removed from Mood Code. The config folder stays on disk.
              {sessionCount > 0
                ? ` ${sessionCount === 1 ? '1 session uses' : `${sessionCount} sessions use`} it; they continue ` +
                  `on the default ${kindLabel} instance.`
                : ''}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction variant="destructive" onClick={() => void handleDelete()}>
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
