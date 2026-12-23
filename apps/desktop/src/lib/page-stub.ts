import { vi } from 'vitest'

// The stores touch the page as they load, and the tests run without one. Import this before anything else.
const element = {
  style: { setProperty: () => undefined, removeProperty: () => undefined },
  classList: { toggle: () => false, add: () => undefined, remove: () => undefined },
  dataset: {},
  setAttribute: () => undefined,
  append: () => undefined,
  appendChild: () => undefined,
  addEventListener: () => undefined
}

vi.stubGlobal('document', {
  documentElement: element,
  head: element,
  body: element,
  createElement: () => element,
  createTextNode: () => element,
  querySelector: () => null,
  getElementById: () => null,
  getElementsByTagName: () => [element],
  addEventListener: () => undefined,
  fonts: { ready: Promise.resolve() }
})
vi.stubGlobal('window', globalThis)
vi.stubGlobal('getComputedStyle', () => ({ getPropertyValue: () => '' }))
vi.stubGlobal('location', { pathname: '/', origin: 'http://localhost', href: 'http://localhost/', search: '' })
vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: () => undefined }))
vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => undefined, removeItem: () => undefined })
vi.stubGlobal('addEventListener', () => undefined)
vi.stubGlobal('__TAURI_INTERNALS__', {
  metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main', windowLabel: 'main' } },
  invoke: () => Promise.resolve(null),
  transformCallback: () => 0
})
