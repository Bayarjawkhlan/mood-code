import '@/lib/page-stub'
import { expect, it } from 'vitest'
import { noteOnScreen, showOnScreen } from './on-screen'
import { useGitEditor } from './store'

it('forgets the count of a file once no view shows it', () => {
  const seen = () => useGitEditor.getState().onScreen['/p/a.txt']
  const [first, second] = [showOnScreen('/p/a.txt'), showOnScreen('/p/a.txt')]
  noteOnScreen('/p/a.txt', { count: 2, hasLoose: false })
  first()
  expect(seen()?.count).toBe(2)
  second()
  expect(seen()).toBeUndefined()
})
