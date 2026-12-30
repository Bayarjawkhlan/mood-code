import { expect, it } from 'vitest'
import { servedPath } from './remote'

it('asks the scheme for a remote file under a folder of its own', () => {
  expect(servedPath('moodenv://env-1/p1/site/a page.html')).toBe('/@environments/env-1/p1/site/a page.html')
  expect(servedPath('/work/site/a.html')).toBe('/work/site/a.html')
})
