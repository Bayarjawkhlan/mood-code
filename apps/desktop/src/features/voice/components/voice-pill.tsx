import { useLingui } from '@lingui/react/macro'
import { useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import { Spinner } from '@/components/ui/spinner'
import { activateLanguage } from '@/lib/i18n'
import { ipc } from '@/lib/ipc'
import type { PillReason, PillState, PillTrouble, PillView } from '@/lib/ipc'
import { prefersReducedMotion } from '@/lib/motion'
import { cn, isMacOS } from '@/lib/utils'
import { CheckIcon, SquareIcon, XIcon } from 'lucide-react'
import { FLAT_BARS, nextBars } from '../pill-bars'

type Shown = { state: PillState; bars: ReadonlyArray<number> }

const report = (error: unknown) => console.error('The voice pill could not reach Mood Code', error)

export const VoicePill = () => {
  const [shown, setShown] = useState<Shown | null>(null)

  useEffect(() => {
    ipc
      .voicePillWatch((state) => {
        activateLanguage(state.locale === 'de' ? 'de' : 'en')
        document.documentElement.toggleAttribute('data-solid', isMacOS())
        if (state.reducedMotion) document.documentElement.dataset.motion = 'reduced'
        else delete document.documentElement.dataset.motion
        const { view } = state
        setShown((last) => ({
          state,
          bars: view?.type === 'listening' ? nextBars(last?.bars ?? FLAT_BARS, view.level) : FLAT_BARS
        }))
      })
      .catch(report)
  }, [])

  // Mood Code turns the microphone off when the page does not say that it shows the pill.
  const version = shown?.state.version
  useEffect(() => {
    if (version !== undefined) ipc.voicePillSeen(version).catch(report)
  }, [version])

  if (!shown?.state.view) return null
  return <Capsule view={shown.state.view} bars={shown.bars} />
}

type CapsuleProps = { view: PillView; bars: ReadonlyArray<number> }

const Capsule = ({ view, bars }: CapsuleProps) => {
  const { t } = useLingui()

  const handleCancel = () => void ipc.voicePillCancel().catch(report)
  const handleStop = () => void ipc.voicePillStop().catch(report)

  switch (view.type) {
    case 'listening':
      return (
        <Frame label={t`Dictation, listening`}>
          <PillButton label={t`Cancel dictation`} onPress={handleCancel}>
            <XIcon className='size-4' />
          </PillButton>
          {prefersReducedMotion() ? <Level level={view.level} /> : <Bars bars={bars} />}
          <PillButton label={t`Stop and insert the text`} isStop onPress={handleStop}>
            <SquareIcon className='size-2.5 fill-current' />
          </PillButton>
        </Frame>
      )
    case 'writing':
      return (
        <Frame label={t`Dictation, writing the text`}>
          <PillButton label={t`Cancel dictation`} onPress={handleCancel}>
            <XIcon className='size-4' />
          </PillButton>
          <span className='flex flex-1 justify-center pr-7'>
            <Spinner className='size-4 text-white/80' />
          </span>
        </Frame>
      )
    case 'done':
      return (
        <Frame label={t`The text was inserted`}>
          <span className='flex flex-1 justify-center'>
            <CheckIcon className='size-5' />
          </span>
        </Frame>
      )
    case 'copied':
      return <Note>{isMacOS() ? t`Copied. Press ⌘V` : t`Copied. Press Ctrl+V`}</Note>
    case 'nothingHeard':
      return <Note>{t`Nothing heard`}</Note>
    case 'kept':
      return <Kept why={view.why} onClose={handleCancel} />
    case 'failed':
      return <Trouble trouble={view.trouble} onClose={handleCancel} />
  }
}

type FrameProps = { label?: string; children: ReactNode }

const Frame = ({ label, children }: FrameProps) => (
  <div
    role='status'
    aria-label={label}
    className='flex h-full items-center gap-2 rounded-full border border-white/10 bg-neutral-950 px-2 text-white'
  >
    {children}
  </div>
)

const Note = ({ children }: { children: ReactNode }) => (
  <Frame>
    <span className='flex-1 truncate px-2 text-center text-[13px]'>{children}</span>
  </Frame>
)

type KeptProps = { why: PillReason; onClose: () => void }

const Kept = ({ why, onClose }: KeptProps) => {
  const { t } = useLingui()
  const text = useReasonText(why)
  return (
    <Frame>
      <PillButton label={t`Throw the text away`} onPress={onClose}>
        <XIcon className='size-4' />
      </PillButton>
      <span title={text} className='line-clamp-2 flex-1 text-xs leading-4 text-pretty'>
        {text}
      </span>
      <button
        type='button'
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => void ipc.voicePillCopy().catch(report)}
        className='h-7 shrink-0 rounded-full bg-white px-3 text-xs font-medium text-neutral-950 hover:bg-white/85'
      >
        {t`Copy text`}
      </button>
    </Frame>
  )
}

const useReasonText = (why: PillReason) => {
  const { t } = useLingui()
  switch (why.type) {
    case 'password':
      return t`The clipboard holds a password, so your text was not copied.`
    case 'changed':
      return t`You copied something else, so your text was not copied.`
    case 'failed':
      return t`Your text was not copied. ${why.message}`
  }
}

type TroubleProps = { trouble: PillTrouble; onClose: () => void }

const Trouble = ({ trouble, onClose }: TroubleProps) => {
  const { t } = useLingui()
  const text = useTroubleText(trouble)
  return (
    <Frame>
      <PillButton label={t`Close`} onPress={onClose}>
        <XIcon className='size-4' />
      </PillButton>
      <span title={text} className='line-clamp-2 flex-1 pr-3 text-xs leading-4 text-pretty'>
        {text}
      </span>
    </Frame>
  )
}

const useTroubleText = (trouble: PillTrouble) => {
  const { t } = useLingui()
  switch (trouble.type) {
    case 'microphoneNotAllowed':
      return t`Mood Code may not use the microphone. Allow it in the system settings.`
    case 'noMicrophone':
      return t`No microphone is connected.`
    case 'microphoneBusy':
      return t`Could not open the microphone. Another app may be using it.`
    case 'alreadyRecording':
      return t`A dictation is already recording in Mood Code.`
    case 'noModel':
      return t`The speech model is missing. Mood Code downloads it now, then try again.`
    case 'other':
      return trouble.message
  }
}

type PillButtonProps = { label: string; isStop?: boolean; onPress: () => void; children: ReactNode }

const PillButton = ({ label, isStop = false, onPress, children }: PillButtonProps) => (
  <button
    type='button'
    aria-label={label}
    title={label}
    // Keeps the focus where the text goes.
    onMouseDown={(event) => event.preventDefault()}
    onClick={onPress}
    className={cn(
      'flex size-7 shrink-0 items-center justify-center rounded-full',
      isStop ? 'bg-red-600 hover:bg-red-500' : 'bg-white/15 hover:bg-white/25'
    )}
  >
    {children}
  </button>
)

const Bars = ({ bars }: { bars: ReadonlyArray<number> }) => (
  <span aria-hidden className='flex h-6 flex-1 items-center justify-center gap-[3px]'>
    {bars.map((bar, index) => (
      <span
        key={index}
        style={{ transform: `scaleY(${bar})` }}
        className='h-full w-[3px] rounded-full bg-white transition-transform duration-100 ease-linear'
      />
    ))}
  </span>
)

const Level = ({ level }: { level: number }) => (
  <span aria-hidden className='h-1.5 flex-1 overflow-hidden rounded-full bg-white/20'>
    <span
      style={{ transform: `scaleX(${Math.min(1, Math.sqrt(level))})` }}
      className='block h-full origin-left rounded-full bg-white'
    />
  </span>
)
