import { Trans, useLingui } from '@lingui/react/macro'
import { openUrl } from '@tauri-apps/plugin-opener'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { Switch } from '@/components/ui/switch'
import { revealInFinder } from '@/features/files/utils'
import { formatCombo, parseBinding } from '@/features/shortcuts/utils'
import { useTranslate } from '@/lib/i18n'
import type { UserPlugin } from '@/lib/ipc'
import { Trash2Icon } from 'lucide-react'
import { commandId } from '../contributions'
import { useUserPlugins } from '../store'
import {
  checkForUpdate,
  checkPlugin,
  reloadPlugin,
  reviewChanges,
  setPluginEnabled,
  takenKeyOf,
  updateUserPlugin
} from '../utils'
import { PluginAccess } from './plugin-access'
import { ProblemItems } from './plugin-notices'
import { PluginOrigin } from './plugin-origin'

const TakenKeys = ({ plugin }: { plugin: UserPlugin }) => {
  const translate = useTranslate()
  const commands = plugin.manifest?.contributes.commands ?? []
  const taken = commands.flatMap((command) => takenKeyOf(commandId(plugin.id, command.id)) ?? [])
  if (taken.length === 0) return null
  return (
    <ul className='flex flex-col gap-1 text-[13px] text-warn'>
      {taken.map(({ title, keys, by }) => {
        const binding = parseBinding(keys)
        const shown = binding ? formatCombo(binding) : keys
        const owner = by === null ? null : translate(by)
        return (
          <li key={title}>
            {owner === null ? (
              <Trans>
                The shortcut {shown} for {title} cannot be used. Pick one in Settings → Shortcuts.
              </Trans>
            ) : (
              <Trans>
                The shortcut {shown} for {title} is taken by {owner}. Pick another one in Settings → Shortcuts.
              </Trans>
            )}
          </li>
        )
      })}
    </ul>
  )
}

export const UserPluginDetailDialog = ({ plugin, onClose }: { plugin: UserPlugin; onClose: () => void }) => {
  const { t } = useLingui()
  const openRemove = useUserPlugins((state) => state.openRemove)
  const { name, manifest, source, health } = plugin
  const homepage = manifest?.homepage ?? null
  const isFolder = source.type === 'folder'

  const handleRemove = () => {
    onClose()
    openRemove(plugin.id)
  }

  return (
    <Dialog open onOpenChange={(isOpen) => (isOpen ? null : onClose())}>
      <DialogContent
        className='flex max-h-[85vh] flex-col gap-4 sm:max-w-xl'
        onOpenAutoFocus={(event) => event.preventDefault()}
      >
        <DialogHeader>
          <DialogTitle className='flex items-center gap-3 pr-8'>
            <span className='min-w-0 flex-1 truncate'>
              {name}
              {manifest ? (
                <span className='pl-2 text-[13px] font-normal text-muted-foreground tabular-nums'>
                  {manifest.version}
                </span>
              ) : null}
            </span>
            <Switch
              aria-label={t`${name} is on`}
              checked={plugin.enabled}
              onCheckedChange={(isOn) => void setPluginEnabled(plugin, isOn)}
            />
          </DialogTitle>
          <DialogDescription>{manifest?.description}</DialogDescription>
        </DialogHeader>
        <div className='flex min-h-0 flex-col gap-4 overflow-y-auto'>
          <div className='flex flex-col gap-1 text-[13px]'>
            <PluginOrigin source={source} />
            {homepage === null ? null : (
              <button
                type='button'
                onClick={() => void openUrl(homepage)}
                className='self-start text-left break-all text-fg2 underline underline-offset-2 focus-ring hover:text-foreground'
              >
                {homepage}
              </button>
            )}
          </div>
          {health === 'broken' ? (
            <div className='flex flex-col gap-2 text-destructive'>
              <p className='text-[13px]'>
                <Trans>The plugin has problems, so nothing from it is used.</Trans>
              </p>
              <ProblemItems items={plugin.problems} />
            </div>
          ) : null}
          {health === 'review' ? (
            <div className='flex items-center gap-3 text-[13px]'>
              <span className='flex-1 text-warn'>
                <Trans>It asks for something new, so it is held back.</Trans>
              </span>
              <Button size='xs' onClick={() => void reviewChanges(plugin)}>
                <Trans>Review changes</Trans>
              </Button>
            </div>
          ) : null}
          <TakenKeys plugin={plugin} />
          {manifest ? <PluginAccess manifest={manifest} commands={plugin.commands} /> : null}
        </div>
        <DialogFooter className='flex-wrap sm:justify-between'>
          <div className='flex flex-wrap gap-2'>
            <Button size='sm' variant='secondary' onClick={() => revealInFinder(plugin.dir)}>
              <Trans>Show in Finder</Trans>
            </Button>
            {isFolder ? (
              <>
                <Button size='sm' variant='secondary' onClick={() => void reloadPlugin(plugin)}>
                  <Trans>Reload</Trans>
                </Button>
                <Button size='sm' variant='secondary' onClick={() => void checkPlugin(plugin)}>
                  <Trans>Check plugin</Trans>
                </Button>
              </>
            ) : (
              <>
                <Button size='sm' variant='secondary' onClick={() => void checkForUpdate(plugin)}>
                  <Trans>Check for updates</Trans>
                </Button>
                <Button size='sm' variant='secondary' onClick={() => void updateUserPlugin(plugin)}>
                  <Trans>Update</Trans>
                </Button>
              </>
            )}
          </div>
          <Button size='sm' variant='ghost' className='text-destructive' onClick={handleRemove}>
            <Trash2Icon data-icon='inline-start' />
            <Trans>Remove…</Trans>
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
