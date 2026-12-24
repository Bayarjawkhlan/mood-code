import { EditorView, WidgetType } from '@codemirror/view'
import { plural, t } from '@lingui/core/macro'
import { createRoot } from 'react-dom/client'
import { displayPath } from '@/features/editor/utils'
import { FileIcon } from '@/features/files/components/file-icon'
import { baseName } from '@/features/files/paths'
import { fitToView } from '@/features/git-editor/fit'
import { MORE_LINES } from './constants'
import type { FileNote, Lock } from './types'
import { openPlace, showMore } from './views'

const releases = new WeakMap<HTMLElement, () => void>()

const noteText = ({ lock, disk }: Pick<TopProps, 'lock' | 'disk'>) => {
  if (lock === 'readOnly') return t`Read only`
  if (lock === 'loading') return t`Loading…`
  if (lock === 'gone') return t`This file can no longer be read`
  switch (disk) {
    case 'changed':
      return t`Changed on disk. Open the file to choose.`
    case 'gone':
      return t`Deleted on disk`
    case 'tooLarge':
    case 'unreadable':
      return t`No longer text on disk. Open the file to choose.`
    case null:
      return null
  }
}

const moreButton = (view: EditorView, dom: HTMLElement, isAbove: boolean, side: 'before' | 'here') => {
  const button = document.createElement('button')
  button.type = 'button'
  button.textContent = isAbove ? `↑ ${MORE_LINES}` : `↓ ${MORE_LINES}`
  const label = isAbove ? t`Show ${MORE_LINES} more lines above` : t`Show ${MORE_LINES} more lines below`
  button.title = label
  button.setAttribute('aria-label', label)
  button.addEventListener('mousedown', (event) => event.preventDefault())
  button.addEventListener('click', () => {
    showMore(view, view.posAtDOM(dom), side, isAbove ? [MORE_LINES, 0] : [0, MORE_LINES])
    view.focus()
  })
  return button
}

const spanOf = (className: string, text = '') => {
  const span = document.createElement('span')
  span.className = className
  span.textContent = text
  return span
}

const hiddenText = (count: number) =>
  spanOf('cm-excerpt-hidden', plural(count, { one: '# hidden line', other: '# hidden lines' }))

const gapRow = () => {
  const row = document.createElement('div')
  row.className = 'cm-excerpt-gap'
  return row
}

type TopProps = FileNote & { path: string; isFirst: boolean; hidden: number; lock: Lock | null }

abstract class ExcerptWidget extends WidgetType {
  ignoreEvent() {
    return true
  }

  destroy(dom: HTMLElement) {
    releases.get(dom)?.()
    releases.delete(dom)
  }
}

export class TopWidget extends ExcerptWidget {
  constructor(readonly props: TopProps) {
    super()
  }

  eq({ props }: TopWidget) {
    const own = this.props
    return (
      own.path === props.path &&
      own.isFirst === props.isFirst &&
      own.hidden === props.hidden &&
      own.lock === props.lock &&
      own.isDirty === props.isDirty &&
      own.disk === props.disk
    )
  }

  get estimatedHeight() {
    return (this.props.isFirst ? 36 : 0) + (this.props.hidden > 0 ? 22 : 0)
  }

  toDOM(view: EditorView) {
    const { path, isFirst, hidden, isDirty } = this.props
    const dom = document.createElement('div')
    dom.className = 'cm-excerpt-top'
    let unmount = () => {}
    if (isFirst) {
      const shownPath = displayPath(path)
      const note = noteText(this.props)
      const head = document.createElement('div')
      head.className = 'cm-excerpt-heading'
      head.setAttribute('role', 'group')
      head.setAttribute('aria-label', isDirty ? t`${shownPath}, unsaved` : shownPath)
      const button = document.createElement('button')
      button.type = 'button'
      button.title = t`Open ${shownPath}`
      button.setAttribute('aria-label', button.title)
      button.addEventListener('mousedown', (event) => event.preventDefault())
      button.addEventListener('click', () => openPlace(view, view.posAtDOM(dom)))
      const icon = spanOf('cm-excerpt-icon')
      const root = createRoot(icon)
      root.render(<FileIcon name={baseName(path)} className='size-3.5' />)
      // React may not unmount a root while CodeMirror updates.
      unmount = () => queueMicrotask(() => root.unmount())
      const folder = shownPath.slice(0, -baseName(path).length).replace(/\/$/, '')
      button.append(icon, spanOf('cm-excerpt-name', baseName(path)), spanOf('cm-excerpt-folder', folder))
      head.append(button)
      if (isDirty) head.append(spanOf('cm-excerpt-unsaved'))
      if (note !== null) head.append(spanOf('cm-excerpt-note', note))
      dom.append(head)
    }
    if (hidden > 0) {
      const row = gapRow()
      if (!isFirst) row.append(moreButton(view, dom, false, 'before'))
      row.append(moreButton(view, dom, true, 'here'), hiddenText(hidden))
      dom.append(row)
    }
    const release = fitToView(view, dom)
    releases.set(dom, () => {
      release()
      unmount()
    })
    return dom
  }
}

export class BelowWidget extends ExcerptWidget {
  constructor(
    readonly path: string,
    readonly hidden: number
  ) {
    super()
  }

  eq(other: BelowWidget) {
    return other.path === this.path && other.hidden === this.hidden
  }

  get estimatedHeight() {
    return 22
  }

  toDOM(view: EditorView) {
    const dom = document.createElement('div')
    dom.className = 'cm-excerpt-top'
    const row = gapRow()
    row.append(moreButton(view, dom, false, 'here'), hiddenText(this.hidden))
    dom.append(row)
    releases.set(dom, fitToView(view, dom))
    return dom
  }
}

export const headingsTheme = EditorView.theme({
  '.cm-excerpt-top': { position: 'sticky', boxSizing: 'border-box', fontFamily: 'var(--font-sans)', cursor: 'default' },
  '.cm-excerpt-heading': {
    display: 'flex',
    alignItems: 'center',
    gap: '8px',
    height: '34px',
    borderTop: '1px solid var(--border)',
    fontSize: '12px'
  },
  '.cm-excerpt-heading > button': {
    display: 'flex',
    minWidth: '0',
    alignItems: 'center',
    gap: '6px',
    padding: '2px 6px',
    borderRadius: '3px'
  },
  '.cm-excerpt-heading > button:hover, .cm-excerpt-gap button:hover': { backgroundColor: 'var(--accent)' },
  '.cm-excerpt-heading > button:focus-visible, .cm-excerpt-gap button:focus-visible': {
    outline: '1px solid var(--ring)'
  },
  '.cm-excerpt-note': {
    minWidth: '0',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
    color: 'var(--code-warning)'
  },
  '.cm-excerpt-gap': {
    display: 'flex',
    alignItems: 'center',
    gap: '4px',
    height: '22px',
    paddingLeft: '2px',
    color: 'var(--muted-foreground)',
    fontSize: '11px'
  },
  '.cm-excerpt-gap button': { padding: '0 4px', borderRadius: '3px', lineHeight: '18px' },
  '.cm-excerpt-hidden': { paddingLeft: '4px' },
  '.cm-excerpt-icon': { width: '14px', height: '14px', flexShrink: '0' },
  '.cm-excerpt-name': { fontWeight: '500' },
  '.cm-excerpt-folder': {
    minWidth: '0',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
    color: 'var(--muted-foreground)'
  },
  '.cm-excerpt-unsaved': {
    width: '6px',
    height: '6px',
    flexShrink: '0',
    borderRadius: '50%',
    backgroundColor: 'var(--foreground)'
  },
  '.cm-excerpt-place': { backgroundColor: 'color-mix(in srgb, var(--warn) 22%, transparent)', borderRadius: '2px' },
  '.cm-lineNumbers .cm-gutterElement': { cursor: 'pointer' }
})
