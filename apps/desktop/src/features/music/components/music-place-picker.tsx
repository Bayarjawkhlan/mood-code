import { useLingui } from '@lingui/react/macro'
import { useState } from 'react'
import { MUSIC_PLACE_OPTIONS } from '@/features/settings/constants'
import { useSettings } from '@/features/settings/store'
import type { Settings } from '@/features/settings/types'
import { trackPointerDrag } from '@/lib/drop-zones'
import { useTranslate } from '@/lib/i18n'
import { cn } from '@/lib/utils'
import { GripVerticalIcon } from 'lucide-react'

type Place = Settings['musicPlace']

const PARTS = [
  { rows: ['w-20', 'w-24', 'w-16'], place: 'pages' },
  { rows: ['w-32', 'w-24', 'w-28', 'w-20'], place: 'settled' },
  { rows: ['w-14'], place: 'footer' }
] as const satisfies ReadonlyArray<{ rows: ReadonlyArray<string>; place: Place }>

export const MusicPlacePicker = ({ id, describedBy }: { id: string; describedBy: string }) => {
  const { t } = useLingui()
  const translate = useTranslate()
  const place = useSettings((state) => state.musicPlace)
  const update = useSettings((state) => state.update)
  const [over, setOver] = useState<Place | null>(null)

  const handlePointerDown = (event: React.PointerEvent) => {
    if (event.button !== 0) return
    let target: Place | null = null
    trackPointerDrag(event, {
      onMove: ({ clientX, clientY }) => {
        const slot = document.elementFromPoint(clientX, clientY)?.closest<HTMLElement>('[data-music-place]')
        target = MUSIC_PLACE_OPTIONS.find((option) => option.id === slot?.dataset.musicPlace)?.id ?? null
        setOver(target)
      },
      onDrop: () => {
        setOver(null)
        if (target) update({ musicPlace: target })
      },
      onCancel: () => setOver(null)
    })
  }

  const handleKeyDown = (event: React.KeyboardEvent) => {
    const by = { ArrowUp: -1, ArrowLeft: -1, ArrowDown: 1, ArrowRight: 1 }[event.key]
    if (by === undefined) return
    event.preventDefault()
    const index = MUSIC_PLACE_OPTIONS.findIndex((option) => option.id === place)
    const next = MUSIC_PLACE_OPTIONS[index + by]
    if (!next) return
    update({ musicPlace: next.id })
    const group = event.currentTarget
    group.querySelector<HTMLElement>(`[data-music-place='${next.id}']`)?.focus()
  }

  return (
    <div
      id={id}
      role='radiogroup'
      aria-label={t`Place in the sidebar`}
      aria-describedby={describedBy}
      onKeyDown={handleKeyDown}
      className='flex w-64 flex-col gap-2 rounded-[3px] border border-line bg-rail p-2'
    >
      {PARTS.map((part) => {
        const option = MUSIC_PLACE_OPTIONS.find((item) => item.id === part.place)
        const isHere = place === part.place
        const label = option ? translate(option.label) : ''
        const lines = (
          <span aria-hidden className='flex flex-col gap-1.5 px-1 py-1'>
            {part.rows.map((width) => (
              <span key={width} className={cn('h-1.5 rounded-full bg-line2', width)} />
            ))}
          </span>
        )
        return (
          <div key={part.place} className='flex flex-col gap-2'>
            {lines}
            <button
              type='button'
              role='radio'
              aria-checked={isHere}
              tabIndex={isHere ? 0 : -1}
              data-music-place={part.place}
              onClick={() => update({ musicPlace: part.place })}
              onPointerDown={isHere ? handlePointerDown : undefined}
              className={cn(
                'flex h-8 items-center gap-1.5 rounded-[3px] border px-2 text-left text-[12px] focus-ring',
                isHere
                  ? 'cursor-grab border-line2 bg-raise text-foreground'
                  : 'border-dashed border-line text-muted-foreground hover:text-foreground',
                over === part.place && 'border-solid border-signal'
              )}
            >
              {isHere ? <GripVerticalIcon aria-hidden className='size-3.5 shrink-0 text-muted-foreground' /> : null}
              <span className='truncate'>{label}</span>
            </button>
          </div>
        )
      })}
      <span aria-hidden className='flex gap-2 border-t border-line px-1 pt-2'>
        {['a', 'b', 'c', 'd'].map((key) => (
          <span key={key} className='size-3 rounded-[2px] bg-line2' />
        ))}
      </span>
    </div>
  )
}
