import { HANDLE_MAX_CHARS } from './constants'

// Mongolian Cyrillic as MNS 5217 writes it in Latin letters, the other Cyrillic letters as in Russian and Ukrainian.
const LETTERS: Readonly<Record<string, string>> = {
  а: 'a',
  б: 'b',
  в: 'v',
  г: 'g',
  ґ: 'g',
  д: 'd',
  е: 'ye',
  є: 'ye',
  ё: 'yo',
  ж: 'j',
  з: 'z',
  и: 'i',
  і: 'i',
  ї: 'yi',
  й: 'i',
  к: 'k',
  л: 'l',
  м: 'm',
  н: 'n',
  о: 'o',
  ө: 'u',
  п: 'p',
  р: 'r',
  с: 's',
  т: 't',
  у: 'u',
  ү: 'u',
  ф: 'f',
  х: 'kh',
  ц: 'ts',
  ч: 'ch',
  ш: 'sh',
  щ: 'sh',
  ъ: 'i',
  ы: 'y',
  ь: 'i',
  э: 'e',
  ю: 'yu',
  я: 'ya',
  ä: 'ae',
  ö: 'oe',
  ü: 'ue',
  ß: 'ss',
  æ: 'ae',
  ø: 'o',
  ł: 'l'
}

const inLatin = (text: string) =>
  [...text.normalize('NFC').toLowerCase()]
    .map((char) => LETTERS[char] ?? char.normalize('NFD').replace(/\p{M}/gu, ''))
    .join('')

// What Rust takes as a handle: `slugify` there leaves it as it is.
export const botHandle = (name: string) => {
  const slug = inLatin(name)
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-/, '')
    .slice(0, HANDLE_MAX_CHARS)
    .replace(/-$/, '')
  return slug === '' ? 'bot' : slug
}

export const isHandle = (handle: string) => /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(handle)

// The number counts towards the length, which Rust checks.
export const freeHandle = (name: string, taken: ReadonlyArray<string>) => {
  const base = botHandle(name)
  let handle = base
  for (let number = 2; taken.includes(handle); number += 1) {
    const end = `-${number}`
    handle = `${base.slice(0, HANDLE_MAX_CHARS - end.length).replace(/-$/, '')}${end}`
  }
  return handle
}
