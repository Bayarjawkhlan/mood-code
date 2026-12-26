const CRC_TABLE = Array.from({ length: 256 }, (_, byte) => {
  let crc = byte
  for (let bit = 0; bit < 8; bit++) crc = crc & 1 ? 0xedb88320 ^ (crc >>> 1) : crc >>> 1
  return crc >>> 0
})

function crc32(bytes: Uint8Array) {
  let crc = 0xffffffff
  for (const byte of bytes) crc = (CRC_TABLE[(crc ^ byte) & 0xff] ?? 0) ^ (crc >>> 8)
  return (crc ^ 0xffffffff) >>> 0
}

function adler32(bytes: Uint8Array) {
  let a = 1
  let b = 0
  for (const byte of bytes) {
    a = (a + byte) % 65_521
    b = (b + a) % 65_521
  }
  return ((b << 16) | a) >>> 0
}

const number = (value: number) => [value >>> 24, (value >>> 16) & 0xff, (value >>> 8) & 0xff, value & 0xff]

function chunk(type: string, data: Uint8Array) {
  const body = new Uint8Array(4 + data.length)
  body.set([...type].map((letter) => letter.charCodeAt(0)))
  body.set(data, 4)
  return [new Uint8Array(number(data.length)), body, new Uint8Array(number(crc32(body)))]
}

// Deflate without compression: the picture is small, and this runs only against the demo desktop.
function stored(raw: Uint8Array) {
  const parts: Uint8Array[] = [new Uint8Array([0x78, 0x01])]
  for (let at = 0; at < raw.length; at += 65_535) {
    const block = raw.subarray(at, at + 65_535)
    const isLast = at + 65_535 >= raw.length
    const size = block.length
    parts.push(new Uint8Array([isLast ? 1 : 0, size & 0xff, size >> 8, ~size & 0xff, (~size >> 8) & 0xff]), block)
  }
  parts.push(new Uint8Array(number(adler32(raw))))
  return join(parts)
}

function join(parts: readonly Uint8Array[]) {
  const whole = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0))
  let at = 0
  for (const part of parts) {
    whole.set(part, at)
    at += part.length
  }
  return whole
}

export type Rect = { x: number; y: number; width: number; height: number; color: number }

// Up to 16 colours, two pixels in a byte. The first colour fills what no rectangle covers.
export function drawPicture(width: number, height: number, palette: readonly number[], rects: readonly Rect[]) {
  const pixels = new Uint8Array(width * height)
  for (const { x, y, width: w, height: h, color } of rects)
    for (let row = Math.max(0, Math.round(y)); row < Math.min(height, Math.round(y + h)); row++)
      pixels.fill(color, row * width + Math.max(0, Math.round(x)), row * width + Math.min(width, Math.round(x + w)))

  const stride = Math.ceil(width / 2)
  const raw = new Uint8Array((stride + 1) * height)
  for (let row = 0; row < height; row++)
    for (let at = 0; at < stride; at++) {
      const left = pixels[row * width + at * 2] ?? 0
      const right = at * 2 + 1 < width ? (pixels[row * width + at * 2 + 1] ?? 0) : 0
      raw[row * (stride + 1) + 1 + at] = (left << 4) | right
    }

  const png = join([
    new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    ...chunk('IHDR', new Uint8Array([...number(width), ...number(height), 4, 3, 0, 0, 0])),
    ...chunk('PLTE', new Uint8Array(palette.flatMap((color) => number(color).slice(1)))),
    ...chunk('IDAT', stored(raw)),
    ...chunk('IEND', new Uint8Array())
  ])
  let text = ''
  for (let at = 0; at < png.length; at += 4096) text += String.fromCharCode(...png.subarray(at, at + 4096))
  return btoa(text)
}
