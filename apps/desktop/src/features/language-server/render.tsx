import { I18nProvider } from '@lingui/react'
import { createRoot } from 'react-dom/client'
import type { ReactNode } from 'react'
import { flushSync } from 'react-dom'
import { i18n } from '@/lib/i18n'
import { LucideProvider } from 'lucide-react'

export const renderInto = (dom: HTMLElement, node: ReactNode) => {
  const root = createRoot(dom)
  // Rendered before CodeMirror measures the tooltip, so its first position already fits the content.
  flushSync(() =>
    root.render(
      <I18nProvider i18n={i18n}>
        <LucideProvider strokeWidth={1.5}>{node}</LucideProvider>
      </I18nProvider>
    )
  )
  // React may not unmount a root during CodeMirror's update, which is where tooltips are destroyed.
  return () => queueMicrotask(() => root.unmount())
}
