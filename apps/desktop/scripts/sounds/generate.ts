import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

// Every notification sound is synthesized here, so the app bundles no third-party audio.
// Ids match NOTIFICATION_SOUNDS in src/features/notifications/constants.ts and SOUNDS in src-tauri/src/app/notify.rs.

const RATE = 24_000
const PEAK = 0.7

type Partial = { ratio: number; gain: number; decay: number }
type Note = { at: number; freq: number; length: number; partials: Array<Partial>; glide?: number }

const bell = (decay: number): Array<Partial> => [
  { ratio: 1, gain: 1, decay },
  { ratio: 2.76, gain: 0.35, decay: decay * 0.5 },
  { ratio: 5.4, gain: 0.12, decay: decay * 0.3 }
]

const SOUNDS: Record<string, Array<Note>> = {
  chime: [
    { at: 0, freq: 880, length: 0.5, partials: bell(0.18) },
    { at: 0.12, freq: 1318.5, length: 0.6, partials: bell(0.22) }
  ],
  ding: [{ at: 0, freq: 1046.5, length: 0.9, partials: bell(0.3) }],
  pop: [{ at: 0, freq: 620, length: 0.12, glide: 0.45, partials: [{ ratio: 1, gain: 1, decay: 0.04 }] }],
  marimba: [
    {
      at: 0,
      freq: 523.25,
      length: 0.4,
      partials: [
        { ratio: 1, gain: 1, decay: 0.12 },
        { ratio: 4, gain: 0.25, decay: 0.03 }
      ]
    },
    {
      at: 0.1,
      freq: 783.99,
      length: 0.45,
      partials: [
        { ratio: 1, gain: 1, decay: 0.14 },
        { ratio: 4, gain: 0.25, decay: 0.03 }
      ]
    }
  ],
  pulse: [
    { at: 0, freq: 740, length: 0.09, partials: [{ ratio: 1, gain: 1, decay: 0.05 }] },
    { at: 0.13, freq: 740, length: 0.09, partials: [{ ratio: 1, gain: 1, decay: 0.05 }] }
  ],
  glass: [
    {
      at: 0,
      freq: 1567.98,
      length: 0.8,
      partials: [
        { ratio: 1, gain: 1, decay: 0.25 },
        { ratio: 2.32, gain: 0.4, decay: 0.15 },
        { ratio: 4.25, gain: 0.2, decay: 0.08 }
      ]
    }
  ],
  soft: [
    {
      at: 0,
      freq: 392,
      length: 0.7,
      partials: [
        { ratio: 1, gain: 1, decay: 0.25 },
        { ratio: 2, gain: 0.2, decay: 0.15 }
      ]
    },
    {
      at: 0.16,
      freq: 523.25,
      length: 0.7,
      partials: [
        { ratio: 1, gain: 1, decay: 0.25 },
        { ratio: 2, gain: 0.2, decay: 0.15 }
      ]
    }
  ]
}

// 4 ms fade in and out, so no note starts or ends with a click.
const EDGE = 0.004

const render = (notes: Array<Note>) => {
  const seconds = Math.max(...notes.map((note) => note.at + note.length))
  const samples = new Float64Array(Math.ceil(seconds * RATE))
  for (const note of notes) {
    const start = Math.round(note.at * RATE)
    const count = Math.round(note.length * RATE)
    let phase = 0
    for (let index = 0; index < count && start + index < samples.length; index += 1) {
      const time = index / RATE
      const freq = note.glide ? note.freq * note.glide ** (time / note.length) : note.freq
      phase += (2 * Math.PI * freq) / RATE
      const edge = Math.min(1, time / EDGE, (note.length - time) / EDGE)
      let value = 0
      for (const partial of note.partials)
        value += partial.gain * Math.exp(-time / partial.decay) * Math.sin(phase * partial.ratio)
      samples[start + index] = (samples[start + index] ?? 0) + value * edge
    }
  }
  const peak = samples.reduce((max, value) => Math.max(max, Math.abs(value)), 0) || 1
  return samples.map((value) => (value / peak) * PEAK)
}

const wav = (samples: Float64Array) => {
  const buffer = Buffer.alloc(44 + samples.length * 2)
  buffer.write('RIFF', 0)
  buffer.writeUInt32LE(36 + samples.length * 2, 4)
  buffer.write('WAVE', 8)
  buffer.write('fmt ', 12)
  buffer.writeUInt32LE(16, 16)
  buffer.writeUInt16LE(1, 20)
  buffer.writeUInt16LE(1, 22)
  buffer.writeUInt32LE(RATE, 24)
  buffer.writeUInt32LE(RATE * 2, 28)
  buffer.writeUInt16LE(2, 32)
  buffer.writeUInt16LE(16, 34)
  buffer.write('data', 36)
  buffer.writeUInt32LE(samples.length * 2, 40)
  samples.forEach((value, index) => buffer.writeInt16LE(Math.round(value * 0x7fff), 44 + index * 2))
  return buffer
}

const out = join(dirname(fileURLToPath(import.meta.url)), '../../src-tauri/sounds')
mkdirSync(out, { recursive: true })
for (const [id, notes] of Object.entries(SOUNDS)) {
  const file = join(out, `${id}.wav`)
  writeFileSync(file, wav(render(notes)))
  console.log(`Wrote ${file}`)
}
