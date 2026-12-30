import { expect, it } from 'vitest'
import { besideModel } from './model-scene'

it('loads the parts of a model from where the model is, and nothing from the web', () => {
  const onDesktop = besideModel('mood-preview://localhost/project/a.gltf')
  expect(onDesktop('mood-preview://localhost/project/a.bin')).toBe('mood-preview://localhost/project/a.bin')
  expect(onDesktop('blob:null/1')).toBe('blob:null/1')
  expect(onDesktop('https://a.b/track.png')).toBe('data:,')
  const onPhone = besideModel('blob:null/2')
  expect(onPhone('data:image/png;base64,AA')).toBe('data:image/png;base64,AA')
  expect(onPhone('https://a.b/track.png')).toBe('data:,')
})
