import { expect, it } from 'vitest'
import { useUserPlugins } from './store'

it('never changes a link question the user is reading', () => {
  const { askForLink, closeLink } = useUserPlugins.getState()
  const first = { pluginName: 'One', url: 'https://example.com/', host: 'example.com' }
  const second = { pluginName: 'One', url: 'https://example.com/?data=secret', host: 'example.com' }
  expect(askForLink(first)).toBe(true)
  expect(askForLink(second)).toBe(false)
  expect(useUserPlugins.getState().linkRequest).toEqual(first)
  closeLink()
  expect(askForLink(second)).toBe(true)
  expect(useUserPlugins.getState().linkRequest).toEqual(second)
})
