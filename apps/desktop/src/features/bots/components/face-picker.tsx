import { Trans, useLingui } from '@lingui/react/macro'
import { useRef } from 'react'
import type { ChangeEvent } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { useTranslate } from '@/lib/i18n'
import type { Face } from '@/lib/ipc'
import { cn } from '@/lib/utils'
import { ImageIcon } from 'lucide-react'
import { FACE_CHARACTER_LABELS, FACE_COLOR_LABELS } from '../constants'
import { FACE_CHARACTERS, FACE_COLORS } from '../faces'
import { pictureFrom } from '../setup'
import { BotAvatar } from './bot-avatar'
import { BotFace } from './bot-face'

type FacePickerProps = { value: Face; onChange: (face: Face) => void }

export const FacePicker = ({ value, onChange }: FacePickerProps) => {
  const { t } = useLingui()
  const translate = useTranslate()

  const inputRef = useRef<HTMLInputElement>(null)

  const drawn = value.type === 'drawn' ? value : ({ type: 'drawn', character: 'calm', color: 'green' } as const)

  const handleFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    try {
      onChange({ type: 'picture', dataUrl: await pictureFrom(file) })
    } catch (error) {
      console.error('Could not read the picture', error)
      toast.error(t`That picture could not be read. Use a PNG, JPEG or WebP image.`)
    }
  }

  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type='button'
          aria-label={t`Choose a face`}
          title={t`Choose a face`}
          className='flex size-14 shrink-0 items-center justify-center rounded-[3px] border border-line focus-ring hover:bg-raise'
        >
          <BotAvatar face={value} size='xl' />
        </button>
      </PopoverTrigger>
      <PopoverContent align='start' className='flex w-80 flex-col gap-3 p-3'>
        <div role='radiogroup' aria-label={t`Face`} className='grid grid-cols-8 gap-1'>
          {FACE_CHARACTERS.map((character) => {
            const isChosen = value.type === 'drawn' && value.character === character
            const label = translate(FACE_CHARACTER_LABELS[character])
            return (
              <button
                key={character}
                type='button'
                role='radio'
                aria-checked={isChosen}
                aria-label={label}
                title={label}
                onClick={() => onChange({ ...drawn, character })}
                className={cn(
                  'flex aspect-square items-center justify-center rounded-[3px] border border-transparent focus-ring hover:bg-raise',
                  isChosen && 'border-foreground'
                )}
              >
                <BotFace character={character} color={drawn.color} className='size-7' />
              </button>
            )
          })}
        </div>
        <div role='radiogroup' aria-label={t`Color`} className='grid grid-cols-8 gap-1 border-t border-line pt-3'>
          {FACE_COLORS.map((color) => {
            const isChosen = value.type === 'drawn' && value.color === color
            const label = translate(FACE_COLOR_LABELS[color])
            return (
              <button
                key={color}
                type='button'
                role='radio'
                aria-checked={isChosen}
                aria-label={label}
                title={label}
                onClick={() => onChange({ ...drawn, color })}
                className={cn(
                  'flex aspect-square items-center justify-center rounded-[3px] border border-transparent focus-ring hover:bg-raise',
                  isChosen && 'border-foreground'
                )}
              >
                <BotFace character={drawn.character} color={color} className='size-5' />
              </button>
            )
          })}
        </div>
        <div className='flex items-center border-t border-line pt-3'>
          <Button type='button' size='sm' variant='secondary' onClick={() => inputRef.current?.click()}>
            <ImageIcon data-icon='inline-start' />
            <Trans>Use a picture…</Trans>
          </Button>
          <input
            ref={inputRef}
            type='file'
            accept='image/png,image/jpeg,image/webp'
            hidden
            onChange={(event) => void handleFile(event)}
          />
        </div>
      </PopoverContent>
    </Popover>
  )
}
