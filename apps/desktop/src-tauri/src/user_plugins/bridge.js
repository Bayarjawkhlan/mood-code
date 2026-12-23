;(() => {
  const host = window.parent
  const waiting = new Map()
  const listeners = { context: new Set(), theme: new Set() }
  let nextId = 1

  const applyTheme = (theme) => {
    if (!theme || typeof theme.css !== 'object') return
    const root = document.documentElement
    for (const [name, value] of Object.entries(theme.css)) root.style.setProperty(name, value)
    root.style.colorScheme = theme.kind
    root.dataset.theme = theme.kind
  }

  const call = (name, args = {}) =>
    new Promise((resolve, reject) => {
      const id = nextId++
      waiting.set(id, { resolve, reject })
      host.postMessage({ mood: 1, id, call: name, args }, '*')
    })

  window.addEventListener('message', (event) => {
    if (event.source !== host || event.data?.mood !== 1) return
    const { id, ok, value, error, event: name, ping } = event.data
    if (ping !== undefined) {
      host.postMessage({ mood: 1, pong: ping }, '*')
      return
    }
    if (name === 'theme') applyTheme(value)
    if (name !== undefined) {
      for (const listener of listeners[name] ?? []) listener(value)
      return
    }
    const call = waiting.get(id)
    if (!call) return
    waiting.delete(id)
    if (ok) call.resolve(value)
    else call.reject(new Error(error))
  })

  // The page puts the theme in the frame's name, so the first paint already has it.
  try {
    applyTheme(JSON.parse(window.name).theme)
  } catch {}

  const response = ({ body, ...rest }) => ({
    ...rest,
    text: async () => body,
    json: async () => JSON.parse(body)
  })

  const mood = {
    context: () => call('context'),
    on: (name, listener) => {
      if (!listeners[name]) throw new Error(`There is no event called ${name}`)
      listeners[name].add(listener)
      return () => listeners[name].delete(listener)
    },
    storage: {
      get: (key) => call('storage.get', { key }),
      set: (key, value) => call('storage.set', { key, value: value ?? null }),
      delete: (key) => call('storage.delete', { key }),
      keys: () => call('storage.keys')
    },
    openFile: (path, line) => call('openFile', { path, line }),
    openTool: (id) => call('openTool', { id }),
    openUrl: (url) => call('openUrl', { url: String(url) }),
    status: { set: (id, text) => call('status.set', { id, text: String(text) }) },
    files: {
      read: (path) => call('files.read', { path }),
      list: (path = '') => call('files.list', { path }),
      search: (query, options = {}) => call('files.search', { query, ...options }),
      stat: (path) => call('files.stat', { path }),
      write: (path, text) => call('files.write', { path, text: String(text) }),
      delete: (path) => call('files.delete', { path })
    },
    git: {
      status: () => call('git.status'),
      diff: (options = {}) => call('git.diff', options),
      log: (options = {}) => call('git.log', options)
    },
    threads: { list: () => call('threads.list') },
    composer: { insert: (text) => call('composer.insert', { text: String(text) }) },
    notify: (title, body = '') => call('notify', { title: String(title), body: String(body) }),
    fetch: (url, init = {}) =>
      call('fetch', { url: String(url), method: init.method, headers: init.headers, body: init.body }).then(response),
    run: (program, args = [], stdin = '') => call('run', { program, args, stdin })
  }
  for (const part of Object.values(mood)) Object.freeze(part)
  Object.defineProperty(window, 'mood', { value: Object.freeze(mood), enumerable: true })

  host.postMessage({ mood: 1, ready: true }, '*')
})()
