import { useEffect, useState } from 'react'
import { DEFAULT_LABELS } from './labels'
import type { ViewerLabels } from './labels'

const SIZES = [48, 32, 24, 18, 14]

const SENTENCE = 'The quick brown fox jumps over the lazy dog'

const ALPHABETS = [
  'ABCDEFGHIJKLMNOPQRSTUVWXYZ',
  'abcdefghijklmnopqrstuvwxyz',
  'ÄÖÜßÀÇÉÈÑØÅæœ',
  'АБВГДЕЁЖЗИЙКЛМНОӨПРСТУҮФХЦЧШЩЪЫЬЭЮЯ',
  'абвгдеёжзийклмноөпрстуүфхцчшщъыьэюя',
  '0123456789 !?&@#%$€£₮ .,:;… “” ‘’ «» ()[]{} +−×÷=<>'
]

let fontCount = 0

type FontViewerProps = { load: () => Promise<ArrayBuffer>; isShort?: boolean; labels?: ViewerLabels }

export const FontViewer = ({ load, isShort = false, labels = DEFAULT_LABELS }: FontViewerProps) => {
  const [family, setFamily] = useState<string | null>(null)
  const [hasFailed, setFailed] = useState(false)

  useEffect(() => {
    let isCurrent = true
    let face: FontFace | null = null
    const show = async () => {
      const name = `mv-font-${++fontCount}`
      const loaded = await new FontFace(name, await load()).load()
      if (!isCurrent) return
      face = loaded
      document.fonts.add(loaded)
      setFamily(name)
      setFailed(false)
    }
    show().catch(() => {
      if (isCurrent) setFailed(true)
    })
    return () => {
      isCurrent = false
      if (face) document.fonts.delete(face)
    }
  }, [load])

  if (family === null || hasFailed)
    return (
      <p className='mv-message' role='status'>
        {hasFailed ? labels.fontFailed : labels.loading}
      </p>
    )
  // The fallback draws boxes, so a letter the font does not have is not mistaken for one of its own.
  const fontFamily = `${family}, "Adobe Blank", "Last Resort"`
  return (
    <div className='mv-font' style={{ fontFamily }}>
      {(isShort ? SIZES.slice(1, 3) : SIZES).map((size) => (
        <p key={size} style={{ fontSize: size }}>
          {SENTENCE}
        </p>
      ))}
      <div className='mv-letters'>
        {(isShort ? ALPHABETS.slice(0, 2) : ALPHABETS).map((letters) => (
          <p key={letters}>{letters}</p>
        ))}
      </div>
    </div>
  )
}
