import { Trans, useLingui } from '@lingui/react/macro'
import type { ReactNode } from 'react'
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger
} from '@/components/ui/context-menu'
import { useSettings, useSettingsPage } from '@/features/settings/store'
import type { Settings } from '@/features/settings/types'
import { BarButton } from '@/features/shell/components/bar-button'
import { useRail } from '@/features/sidebar/store'
import { cn } from '@/lib/utils'
import { EyeOffIcon, FolderIcon, PauseIcon, PlayIcon, SettingsIcon } from 'lucide-react'
import { useMusic } from '../store'
import { chooseMusicFolder, isOn, toggleMusicPlaying, useCurrentTrack, useNeedsMusic } from '../utils'
import { AddMusicButton } from './add-music-button'
import { MusicCard } from './music-card'
import { MusicRow } from './music-row'

export const MusicBlock = ({ place }: { place: Settings['musicPlace'] }) => {
  const { t } = useLingui()
  const isHere = useSettings((state) => state.musicShown && state.musicPlace === place)
  const isOpen = useRail((state) => state.musicOpen)
  const needsMusic = useNeedsMusic()

  if (!isHere) return null

  const scrolls = place === 'pages'
  return (
    <MusicMenu>
      <section
        data-tour='music'
        aria-label={t`Music player`}
        className={cn('shrink-0', scrolls ? 'rounded-[3px] border border-line p-1' : 'border-t border-line px-2 py-1')}
      >
        {needsMusic ? (
          <AddMusicButton />
        ) : isOpen ? (
          <>
            {/* In a low window the lists above need the height, so the card shows as a row there. */}
            <div className={cn(!scrolls && 'hidden [@container(min-height:47rem)]:block')}>
              <MusicCard />
            </div>
            {scrolls ? null : (
              <div className='[@container(min-height:47rem)]:hidden'>
                <MusicRow canOpen={false} />
              </div>
            )}
          </>
        ) : (
          <MusicRow canOpen />
        )}
      </section>
    </MusicMenu>
  )
}

export const MusicButton = () => {
  const { t } = useLingui()
  const isShown = useSettings((state) => state.musicShown)
  const status = useMusic((state) => state.now.status)
  const track = useCurrentTrack()
  const needsMusic = useNeedsMusic()

  if (!isShown) return null

  const title = track?.title ?? ''
  const isPlaying = isOn(status)
  const action = isPlaying ? t`Pause music` : t`Play music`
  return (
    <MusicMenu>
      <div data-tour='music'>
        <BarButton
          label={needsMusic ? t`Add your music` : title ? `${action} · ${title}` : action}
          side='right'
          className='size-8'
          onClick={needsMusic ? () => void chooseMusicFolder() : toggleMusicPlaying}
        >
          {needsMusic ? <FolderIcon /> : isPlaying ? <PauseIcon /> : <PlayIcon />}
        </BarButton>
      </div>
    </MusicMenu>
  )
}

const MusicMenu = ({ children }: { children: ReactNode }) => {
  const openSettings = useSettingsPage((state) => state.open)
  const update = useSettings((state) => state.update)

  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>{children}</ContextMenuTrigger>
      <ContextMenuContent className='min-w-56'>
        <ContextMenuItem onSelect={() => openSettings('music')}>
          <SettingsIcon />
          <Trans>Music settings</Trans>
        </ContextMenuItem>
        <ContextMenuSeparator />
        <ContextMenuItem onSelect={() => update({ musicShown: false })}>
          <EyeOffIcon />
          <Trans>Hide music player</Trans>
        </ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>
  )
}
