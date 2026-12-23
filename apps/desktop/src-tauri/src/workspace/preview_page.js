;(() => {
  const MAX_ELEMENTS = 2000
  const MEASURE_MS = 200
  const LOOK_MS = 2500
  const WATCH_MS = 15_000
  const DRAWN = 'img, svg, canvas, video, audio[controls], input, button, textarea, select, hr, progress, meter, object'

  const host = window.parent
  const post = host.postMessage.bind(host)
  const styleOf = window.getComputedStyle.bind(window)
  const later = window.setTimeout.bind(window)
  const root = document.documentElement
  const params = new URLSearchParams(location.search)
  const send = (message) => post({ moodPage: 1, ...message }, '*')

  let theme = {
    scheme: params.get('scheme') === 'light' ? 'light' : 'dark',
    text: params.get('text') ?? '',
    back: params.get('back') ?? ''
  }
  // 'thread' sits on the thread's own colours; 'own' has colours of its own; 'paper' was written for a white page.
  let look = 'thread'
  let canScroll = false
  let isBlocked = false
  let hasLoaded = false
  const startedAt = Date.now()

  // `:where` has no weight, so every rule of the page wins over these colours.
  const style = document.createElement('style')
  const paint = () => {
    const colors =
      look === 'thread'
        ? `color-scheme:${theme.scheme};color:${theme.text}`
        : `color-scheme:light;color:CanvasText${look === 'paper' ? ';background:#fff' : ''}`
    style.textContent = `:where(html){${colors}}${canScroll ? '' : 'html{overflow:hidden!important}'}`
  }
  paint()
  document.currentScript.replaceWith(style)

  const pixel = document.createElement('canvas').getContext('2d', { willReadFrequently: true })
  const colors = new Map()
  const rgba = (color) => {
    let value = colors.get(color)
    if (value === undefined) {
      pixel.clearRect(0, 0, 1, 1)
      pixel.fillStyle = color
      pixel.fillRect(0, 0, 1, 1)
      value = [...pixel.getImageData(0, 0, 1, 1).data]
      colors.set(color, value)
    }
    return value
  }
  const light = (color) => {
    const [r, g, b] = rgba(color).map((part) => {
      const share = part / 255
      return share <= 0.04045 ? share / 12.92 : ((share + 0.055) / 1.055) ** 2.4
    })
    return 0.2126 * r + 0.7152 * g + 0.0722 * b
  }
  const contrast = (one, other) => {
    const [low, high] = [light(one), light(other)].toSorted((a, b) => a - b)
    return (high + 0.05) / (low + 0.05)
  }
  const isFilled = (css) => css.backgroundImage !== 'none' || rgba(css.backgroundColor)[3] > 127

  const elements = () => {
    const found = []
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_ELEMENT)
    while (found.length < MAX_ELEMENTS && walker.nextNode()) found.push(walker.currentNode)
    return found
  }

  const lookOf = (all) => {
    const page = styleOf(document.body)
    if (isFilled(styleOf(root)) || isFilled(page)) return 'own'
    if (contrast(page.color, theme.back) < 3) return 'paper'
    const isUnreadable = all.some((element) => {
      const css = styleOf(element)
      if (rgba(css.backgroundColor)[3] < 128 || element.matches('button, input, select, textarea')) return false
      return element.textContent.trim() !== '' && contrast(css.color, css.backgroundColor) < 2
    })
    return isUnreadable ? 'paper' : 'thread'
  }

  const isDrawn = (element) => {
    const box = element.getBoundingClientRect()
    if (box.width < 1 || box.height < 1) return false
    if (element.matches('script, style, noscript, template')) return false
    if (element.matches('img')) return element.naturalWidth > 0
    if (element.matches(DRAWN)) return true
    const css = styleOf(element)
    if (css.visibility === 'hidden') return false
    if (isFilled(css) || (css.borderTopStyle !== 'none' && parseFloat(css.borderTopWidth) > 0)) return true
    return hasText(element)
  }
  const hasText = (element) =>
    [...element.childNodes].some((node) => node.nodeType === Node.TEXT_NODE && node.data.trim() !== '')

  // Below the window's height the root always reports the window, so the lowest box counts instead.
  const heightOf = (all) => {
    if (root.scrollHeight > innerHeight) return root.scrollHeight
    const margin = parseFloat(styleOf(document.body).marginBottom) || 0
    const bottoms = all.map((element) => {
      const box = element.getBoundingClientRect()
      return box.width > 0 && box.height > 0 ? box.bottom : 0
    })
    return Math.max(root.getBoundingClientRect().bottom, ...bottoms.map((bottom) => bottom + margin)) + scrollY
  }

  let last = ''
  const measure = () => {
    if (!document.body) return
    const all = elements()
    if (look === 'thread' && Date.now() - startedAt < LOOK_MS) {
      look = lookOf(all)
      if (look !== 'thread') paint()
    }
    const report = {
      height: Math.ceil(heightOf(all)),
      view: innerHeight,
      isDrawn: hasText(document.body) || all.some(isDrawn),
      isBlocked,
      isLoaded: hasLoaded
    }
    const key = JSON.stringify(report)
    if (key === last) return
    last = key
    send(report)
  }

  let timer = null
  const measureSoon = () => {
    if (timer !== null) return
    timer = later(() => {
      timer = null
      measure()
    }, MEASURE_MS)
  }

  const boxes = new ResizeObserver(measureSoon)
  const changes = new MutationObserver(measureSoon)
  const start = () => {
    measure()
    boxes.observe(root)
    boxes.observe(document.body)
    changes.observe(root, { childList: true, subtree: true, characterData: true, attributes: true })
    later(() => changes.disconnect(), WATCH_MS)
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start)
  else start()
  window.addEventListener('load', () => {
    measure()
    // Scripts often draw a moment after the page has loaded.
    later(() => {
      hasLoaded = true
      measure()
    }, 600)
  })
  window.addEventListener('resize', measureSoon)
  document.addEventListener('click', measureSoon, true)
  document.addEventListener('input', measureSoon, true)

  document.addEventListener('securitypolicyviolation', () => {
    isBlocked = true
    measureSoon()
  })
  window.addEventListener(
    'error',
    (event) => {
      if (!(event.target instanceof HTMLScriptElement || event.target instanceof HTMLLinkElement)) return
      isBlocked = true
      measureSoon()
    },
    true
  )

  const isWriting = () => document.activeElement !== null && document.activeElement !== document.body
  // The wheel belongs to the thread, so a page that scrolled itself could not be scrolled back.
  const stayAtTop = () => {
    if (!canScroll && !isWriting() && scrollY > 0) scrollTo(0, 0)
  }
  window.addEventListener('scroll', stayAtTop)
  document.addEventListener('focusout', () => later(stayAtTop, 0))

  const mayFocus = () => navigator.userActivation?.isActive !== false
  for (const type of [HTMLElement, SVGElement]) {
    const { focus } = type.prototype
    type.prototype.focus = function (options) {
      if (mayFocus()) focus.call(this, options)
    }
  }
  const focusWindow = window.focus.bind(window)
  window.focus = () => {
    if (mayFocus()) focusWindow()
  }
  window.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !event.defaultPrevented) send({ leave: true })
  })

  window.addEventListener('click', (event) => {
    const link = event.target instanceof Element ? event.target.closest('a[href]') : null
    if (!link || event.defaultPrevented) return
    const target = new URL(link.href, location.href)
    if (target.protocol === location.protocol && target.host === location.host) {
      if (target.pathname === location.pathname && target.hash !== '') return
      // The next page needs the same colours and the same script.
      target.search = location.search
      event.preventDefault()
      location.assign(target)
      return
    }
    event.preventDefault()
    if (target.protocol === 'https:') send({ link: target.href })
  })

  window.addEventListener('message', (event) => {
    if (event.source !== host || event.data?.moodPage !== 1) return
    if (typeof event.data.canScroll === 'boolean') canScroll = event.data.canScroll
    if (event.data.theme) theme = event.data.theme
    paint()
    stayAtTop()
  })
})()
