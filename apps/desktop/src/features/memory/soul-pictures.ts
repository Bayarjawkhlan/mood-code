import type { Rgb } from './types'

const PICTURE_PX = 128
const RING_PX = 7
const IMAGE_SHARE = 0.68
const ICON_SHARE = 0.52

export type PictureColors = { background: string; ring: string; tint: string; family: string }

export const rgbCss = ([red, green, blue]: Rgb) => `rgb(${red} ${green} ${blue})`

const drawCentred = (context: CanvasRenderingContext2D, image: HTMLImageElement, share: number) => {
  const [width, height] = [image.naturalWidth || PICTURE_PX, image.naturalHeight || PICTURE_PX]
  const scale = (PICTURE_PX * share) / Math.max(width, height)
  context.drawImage(
    image,
    (PICTURE_PX - width * scale) / 2,
    (PICTURE_PX - height * scale) / 2,
    width * scale,
    height * scale
  )
}

const iconImage = (icon: SVGElement, color: string) => {
  const copy = icon.cloneNode(true) as SVGElement
  copy.setAttribute('width', String(PICTURE_PX))
  copy.setAttribute('height', String(PICTURE_PX))
  copy.style.color = color
  const image = new Image()
  image.src = `data:image/svg+xml;utf8,${encodeURIComponent(new XMLSerializer().serializeToString(copy))}`
  return image
}

// A picture that has not loaded yet is painted later, then `onReady` asks for a new frame.
export const paintPicture = (avatar: Element, colors: PictureColors, onReady: () => void): HTMLCanvasElement => {
  const canvas = document.createElement('canvas')
  canvas.width = PICTURE_PX
  canvas.height = PICTURE_PX
  const context = canvas.getContext('2d')
  if (!context) return canvas
  const middle = PICTURE_PX / 2
  const icon = avatar.querySelector('svg')
  const style = getComputedStyle(avatar)

  const paint = (draw: () => void) => {
    context.clearRect(0, 0, PICTURE_PX, PICTURE_PX)
    context.beginPath()
    context.arc(middle, middle, middle - RING_PX / 2, 0, Math.PI * 2)
    context.fillStyle = colors.background
    context.fill()
    context.fillStyle = avatar instanceof HTMLImageElement ? colors.tint : style.backgroundColor
    context.fill()
    draw()
    context.beginPath()
    context.arc(middle, middle, middle - RING_PX / 2, 0, Math.PI * 2)
    context.strokeStyle = colors.ring
    context.lineWidth = RING_PX
    context.stroke()
  }

  const image = avatar instanceof HTMLImageElement ? avatar : icon ? iconImage(icon, style.color) : null
  if (image) {
    const share = icon ? ICON_SHARE : IMAGE_SHARE
    const isLoaded = image.complete && image.naturalWidth > 0
    paint(() => {
      if (isLoaded) drawCentred(context, image, share)
    })
    if (!isLoaded) {
      image.addEventListener(
        'load',
        () => {
          paint(() => drawCentred(context, image, share))
          onReady()
        },
        { once: true }
      )
    }
    return canvas
  }
  const initials = (avatar.textContent ?? '').trim()
  paint(() => {
    context.fillStyle = style.color
    context.font = `600 ${PICTURE_PX * (Array.from(initials).length > 2 ? 0.3 : 0.4)}px ${colors.family}`
    context.textAlign = 'center'
    context.textBaseline = 'middle'
    context.fillText(initials, middle, middle * 1.04)
  })
  return canvas
}
