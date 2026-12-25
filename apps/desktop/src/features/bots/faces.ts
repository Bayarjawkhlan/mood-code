import type { Bot, Face, FaceCharacter, FaceColor } from '@/lib/ipc'

// Mirrored by Rust's `FaceCharacter` and `FaceColor`, which refuse any other. Bots from before faces get one by
// position in these lists, so new ones go at the end.
export const FACE_CHARACTERS = [
  'calm',
  'cheery',
  'sleepy',
  'curious',
  'grumpy',
  'startled',
  'focused',
  'shy',
  'sly',
  'proud',
  'frazzled',
  'cool',
  'dreamy',
  'chatty',
  'picky',
  'winky'
] as const satisfies ReadonlyArray<FaceCharacter>

export const FACE_COLORS = [
  'red',
  'orange',
  'yellow',
  'green',
  'cyan',
  'blue',
  'purple',
  'gray'
] as const satisfies ReadonlyArray<FaceColor>

export type DrawnFace = Extract<Face, { type: 'drawn' }>

export const hash = (text: string) => {
  let value = 2166136261
  for (const char of text) value = Math.imul(value ^ (char.codePointAt(0) ?? 0), 16777619)
  return value >>> 0
}

export const faceFromName = (name: string): DrawnFace => {
  const seed = hash(name.trim().toLowerCase())
  return {
    type: 'drawn',
    character: FACE_CHARACTERS[seed % FACE_CHARACTERS.length] ?? 'calm',
    color: FACE_COLORS[Math.floor(seed / FACE_CHARACTERS.length) % FACE_COLORS.length] ?? 'green'
  }
}

export const faceOf = (bot: Pick<Bot, 'name' | 'face'>): Face => bot.face ?? faceFromName(bot.name)
