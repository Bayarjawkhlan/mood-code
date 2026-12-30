import { Trans, useLingui } from '@lingui/react/macro'
import { IconTooltip } from '@/features/shortcuts/components/icon-button'
import { cn } from '@/lib/utils'
import { useMusic } from '../store'
import { troubleText, useCurrentTrack } from '../utils'

type MusicTitleProps = { hasArtist?: boolean; className?: string }

export const MusicTitle = ({ hasArtist = false, className }: MusicTitleProps) => {
  const { t } = useLingui()
  const status = useMusic((state) => state.now.status)
  const trouble = useMusic((state) => state.now.trouble)
  const track = useCurrentTrack()

  if (trouble) {
    return (
      <span role='status' className={cn('min-w-0 text-[12px] leading-4 text-muted-foreground', className)}>
        {troubleText(trouble)}
      </span>
    )
  }
  if (!track) {
    return (
      <span className={cn('min-w-0 truncate text-[13px] text-muted-foreground', className)}>
        <Trans>Music</Trans>
      </span>
    )
  }

  const { title, artist } = track
  const second = status === 'waiting' ? t`Downloading…` : status === 'held' ? t`Paused while you dictate` : artist
  return (
    <IconTooltip label={artist ? `${title} · ${artist}` : title} side='top'>
      <span className={cn('flex min-w-0 flex-col', className)}>
        <span className='truncate text-[13px] leading-5 text-fg2'>{title}</span>
        {hasArtist && second ? (
          <span className='truncate text-[12px] leading-4 text-muted-foreground'>{second}</span>
        ) : null}
      </span>
    </IconTooltip>
  )
}
