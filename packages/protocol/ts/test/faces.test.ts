import assert from 'node:assert/strict'
import { test } from 'node:test'
import { FACE_DRAWINGS, FACE_HUES, faceColors } from '../faces.ts'
import type { FaceTheme } from '../faces.ts'

const dark: FaceTheme = {
  scheme: 'dark',
  background: '#1a1a18',
  foreground: '#ece9e2',
  ansi: {
    red: '#ec6a5e',
    yellow: '#e8a84c',
    green: '#8cc27a',
    cyan: '#6cc4bd',
    blue: '#62adf2',
    magenta: '#c9a0dc',
    white: '#d6d2c9'
  }
}

test('every character starts with its body', () => {
  assert.equal(Object.keys(FACE_DRAWINGS).length, 16)
  assert.equal(Object.keys(FACE_HUES).length, 8)
  for (const [first] of Object.values(FACE_DRAWINGS)) {
    assert.ok(first?.kind === 'path')
    assert.equal(first.fill, 'skin')
  }
})

test('a colour that already fits its tone comes back unchanged', () => {
  assert.deepEqual(faceColors(dark, 'blue'), { skin: '#62adf2', ink: '#1a1a18', paper: '#ece9e2' })
})

test('ink is the dark one of the two in both schemes', () => {
  const light: FaceTheme = { ...dark, scheme: 'light', background: '#fff', foreground: '#111' }
  assert.equal(faceColors(light, 'gray').ink, '#111')
  assert.equal(faceColors(light, 'gray').paper, '#fff')
})

// The expected values are what WebKit paints for the desktop's CSS.
test('mixing and clamping give what the desktop shows', () => {
  const skins = (['orange', 'yellow', 'gray'] as const).map((color) => faceColors(dark, color).skin)
  assert.deepEqual(skins, ['#ef8c48', '#e9a94e', '#a29e95'])
})
