import { Trans, useLingui } from '@lingui/react/macro'
import { open } from '@tauri-apps/plugin-dialog'
import { useEffect } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Spinner } from '@/components/ui/spinner'
import { Switch } from '@/components/ui/switch'
import { SettingsCard, SettingsGroupHeading, SettingsRowFrame } from '@/features/settings/components/settings-card'
import type { SettingsRowDef } from '@/features/settings/types'
import { ipc } from '@/lib/ipc'
import { isMacOS } from '@/lib/utils'
import { FolderIcon } from 'lucide-react'
import { useMusic } from '../store'
import { sendMusic } from '../utils'
import { TrackList } from './track-list'

export const MusicSection = ({ rows }: { rows: ReadonlyArray<SettingsRowDef> }) => {
  const { t } = useLingui()
  const library = useMusic((state) => state.library)

  useEffect(() => sendMusic(ipc.musicOpen()), [])

  const handleChoose = async () => {
    try {
      const folder = await open({ directory: true, title: t`Choose your music folder` })
      if (folder !== null) await ipc.musicFolderSet(folder)
    } catch (error) {
      toast.error(t`Could not use this folder`, { description: String(error) })
    }
  }

  const { folder, folderProblem, isReading, saveProblem, defaultsOn } = library
  return (
    <div className='flex flex-col gap-8'>
      <SettingsCard rows={rows} />
      <section aria-label={t`Tracks`} className='flex flex-col'>
        <SettingsGroupHeading>
          <Trans>Tracks</Trans>
        </SettingsGroupHeading>
        <SettingsRowFrame
          id='music-defaults'
          title={t`Use the default tracks`}
          description={t`The tracks that come with Mood Code. Each one is downloaded when it is first played.`}
        >
          <Switch
            id='music-defaults'
            aria-describedby='music-defaults-description'
            checked={defaultsOn}
            onCheckedChange={(checked) => sendMusic(ipc.musicDefaultsSet(checked))}
          />
        </SettingsRowFrame>
        <SettingsRowFrame
          id='music-folder'
          title={t`Music folder`}
          description={
            <>
              <Trans>
                MP3, M4A, FLAC, WAV and OGG files in this folder join the playlist by themselves. Mood Code never
                changes them.
              </Trans>
              {folder ? <span className='mt-1 block font-mono text-[11.5px] break-all text-fg2'>{folder}</span> : null}
              {folderProblem ? (
                <span role='status' className='mt-1 block text-warn'>
                  {folderProblem === 'missing' ? (
                    <Trans>This folder can’t be found. Its tracks come back when it does.</Trans>
                  ) : !isMacOS() ? (
                    <Trans>Mood Code may not read this folder. Check who may open it.</Trans>
                  ) : (
                    <Trans>
                      Mood Code may not read this folder. Allow it in System Settings, Privacy & Security, Files and
                      Folders.
                    </Trans>
                  )}
                </span>
              ) : null}
            </>
          }
        >
          <span className='flex items-center gap-2'>
            {isReading ? <Spinner aria-label={t`Reading the folder`} className='size-3.5' /> : null}
            {folder ? (
              <Button variant='ghost' size='sm' onClick={() => sendMusic(ipc.musicFolderSet(null))}>
                <Trans>Remove</Trans>
              </Button>
            ) : null}
            <Button id='music-folder' variant='outline' size='sm' onClick={() => void handleChoose()}>
              <FolderIcon data-icon='inline-start' />
              {folder ? <Trans>Change…</Trans> : <Trans>Choose folder…</Trans>}
            </Button>
          </span>
        </SettingsRowFrame>
        {saveProblem ? (
          <p role='alert' className='py-3 text-[12.5px] text-bad'>
            {saveProblem}
          </p>
        ) : null}
      </section>
      <TrackList />
    </div>
  )
}
