import type { SimulatorKind, SimulatorPlatform } from '@mood-code/protocol'

export type Point = { x: number; y: number }
export type Size = { width: number; height: number }
export type Frame = Point & Size

// A swipe up from a phone's edge starts beside the picture as often as on it.
const EDGE_SLACK = 28

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value))

// Where the picture stands in its space. Larger than the space, it can be moved until its edge shows and no further.
export function frameOf(space: Size, picture: Size, zoom: number, moved: Point): Frame {
  const scale = Math.min(space.width / picture.width, space.height / picture.height) * zoom
  const width = picture.width * scale
  const height = picture.height * scale
  const hiddenX = Math.max(0, (width - space.width) / 2)
  const hiddenY = Math.max(0, (height - space.height) / 2)
  return {
    x: (space.width - width) / 2 + clamp(moved.x, -hiddenX, hiddenX),
    y: (space.height - height) / 2 + clamp(moved.y, -hiddenY, hiddenY),
    width,
    height
  }
}

const roundPlace = (value: number) => Math.round(clamp(value, 0, 1) * 10_000) / 10_000

export function placeAt(frame: Frame, point: Point): Point {
  return { x: roundPlace((point.x - frame.x) / frame.width), y: roundPlace((point.y - frame.y) / frame.height) }
}

function isOn(frame: Frame, { x, y }: Point, slack = 0) {
  return (
    x >= frame.x - slack &&
    x <= frame.x + frame.width + slack &&
    y >= frame.y - slack &&
    y <= frame.y + frame.height + slack
  )
}

export function tapOn(frame: Frame, point: Point): Point | null {
  return isOn(frame, point) ? placeAt(frame, point) : null
}

export function swipeOn(frame: Frame, from: Point, to: Point): { from: Point; to: Point } | null {
  return isOn(frame, from, EDGE_SLACK) ? { from: placeAt(frame, from), to: placeAt(frame, to) } : null
}

export function pointOf(frame: Frame, place: Point): Point {
  return { x: frame.x + place.x * frame.width, y: frame.y + place.y * frame.height }
}

// A screenshot has square corners, so the device's own are cut here, as a part of its shorter side.
export function cornerOf(kind: SimulatorKind, platform: SimulatorPlatform, { width, height }: Size) {
  const short = Math.min(width, height)
  const isTall = Math.max(width, height) / short > 1.9
  switch (kind) {
    case 'phone':
      return isTall ? short * (platform === 'ios' ? 0.14 : 0.08) : 0
    case 'tablet':
      return short * 0.025
    case 'watch':
      return short * 0.2
    case 'tv':
    case 'headset':
      return 0
  }
}
