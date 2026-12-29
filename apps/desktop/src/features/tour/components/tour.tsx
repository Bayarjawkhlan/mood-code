import { Trans } from '@lingui/react/macro'
import { useLayoutEffect, useRef, useState } from 'react'
import { useRouterState } from '@tanstack/react-router'
import { CoverDialog } from '@/components/cover-dialog'
import { Button } from '@/components/ui/button'
import { isSetupPath } from '@/features/setup/open'
import { ComboKeys } from '@/features/shortcuts/components/combo-keys'
import { useCommandKeys } from '@/features/shortcuts/store'
import { useTranslate } from '@/lib/i18n'
import { TOUR_STOPS } from '../constants'
import { placeCard, shownBox } from '../place'
import { useTour } from '../store'
import type { Box, TourStop } from '../types'

export const Tour = () => {
  const isOpen = useTour((state) => state.isOpen)
  const isSetup = useRouterState({ select: (state) => isSetupPath(state.location.pathname) })

  return isOpen && !isSetup ? <TourSteps /> : null
}

const targetOf = (stop: TourStop) =>
  stop.target === null
    ? null
    : ([...document.querySelectorAll<HTMLElement>(stop.target)].find((element) => element.offsetHeight > 0) ?? null)

const TourSteps = () => {
  const stops = useTour((state) => state.stops)
  const setStops = useTour((state) => state.setStops)

  // Read once the app is on the page: right after the setup it comes in the same render as this.
  useLayoutEffect(() => {
    setStops(TOUR_STOPS.filter((stop) => stop.target === null || targetOf(stop) !== null))
    return () => setStops([])
  }, [setStops])

  return stops.length > 0 ? <TourDialog stops={stops} /> : null
}

const TourDialog = ({ stops }: { stops: ReadonlyArray<TourStop> }) => {
  const translate = useTranslate()
  const finish = useTour((state) => state.finish)

  const cardRef = useRef<HTMLDivElement>(null)
  const nextRef = useRef<HTMLButtonElement>(null)
  const [index, setIndex] = useState(0)
  const [box, setBox] = useState<Box | null>(null)
  const [place, setPlace] = useState<{ left: number; top: number } | null>(null)

  const stop = stops[index] ?? TOUR_STOPS[0]
  const keys = useCommandKeys('command' in stop ? stop.command : undefined)

  useLayoutEffect(() => {
    const target = targetOf(stop)
    target?.scrollIntoView({ block: 'nearest' })
    const measure = () => {
      const card = cardRef.current
      if (!card) return
      const view = { width: window.innerWidth, height: window.innerHeight }
      const next = target ? shownBox(target.getBoundingClientRect(), view) : null
      setBox(next)
      setPlace(placeCard(next, { width: card.offsetWidth, height: card.offsetHeight }, view))
    }
    measure()
    window.addEventListener('resize', measure)
    return () => window.removeEventListener('resize', measure)
  }, [stop])

  const isLast = index === stops.length - 1
  const number = index + 1
  const count = stops.length

  const handleNext = () => {
    if (isLast) finish()
    else setIndex(index + 1)
  }

  const handleBack = () => {
    // On the first stop there is no Back button any more to keep the focus.
    if (index === 1) nextRef.current?.focus()
    setIndex(index - 1)
  }

  return (
    <CoverDialog labelledBy='tour-title' describedBy='tour-text' onEscape={finish}>
      {box ? (
        <div
          aria-hidden
          style={{ ...box, boxShadow: '0 0 0 2px var(--ring), 0 0 0 200vmax rgb(0 0 0 / 0.45)' }}
          className='absolute rounded-md motion-safe:transition-all motion-safe:duration-200'
        />
      ) : (
        <div aria-hidden className='absolute inset-0 modal-overlay' />
      )}
      <div
        ref={cardRef}
        style={place ?? { visibility: 'hidden' }}
        className='absolute flex w-80 flex-col gap-4 modal-surface p-4 motion-safe:transition-[left,top] motion-safe:duration-200'
      >
        <div aria-live='polite' className='flex flex-col gap-1.5'>
          <span className='label'>
            <Trans>
              {number} of {count}
            </Trans>
          </span>
          <h1 id='tour-title' className='flex items-center gap-2 text-[15px] font-medium'>
            {translate(stop.title)}
            {keys ? <ComboKeys combo={keys} /> : null}
          </h1>
          <p id='tour-text' className='text-[13px] leading-5 text-pretty text-muted-foreground'>
            {translate(stop.text)}
          </p>
        </div>
        <div className='flex items-center gap-2'>
          {isLast ? null : (
            <Button variant='ghost' size='sm' onClick={finish}>
              <Trans>Skip</Trans>
            </Button>
          )}
          <span className='ml-auto' />
          {index > 0 ? (
            <Button variant='outline' size='sm' onClick={handleBack}>
              <Trans>Back</Trans>
            </Button>
          ) : null}
          <Button ref={nextRef} autoFocus size='sm' onClick={handleNext}>
            {isLast ? <Trans>Done</Trans> : <Trans>Next</Trans>}
          </Button>
        </div>
      </div>
    </CoverDialog>
  )
}
