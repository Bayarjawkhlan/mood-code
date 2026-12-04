import { useState } from 'react'
import type { PanelProps } from 'react-resizable-panels'

import { ResizablePanel } from '@/components/ui/resizable'

import { useLayout } from '../store'

type RememberedPanelProps = Omit<PanelProps, 'defaultSize' | 'onResize'> & {
  widthKey: 'sidebarWidth' | 'editorWidth'
}

export const RememberedPanel = ({ widthKey, ...props }: RememberedPanelProps) => {
  // Read once per mount: the library re-registers a panel whose defaultSize changes, which cancels a drag in progress.
  const [defaultSize] = useState(() => useLayout.getState()[widthKey])

  return <ResizablePanel defaultSize={defaultSize} groupResizeBehavior="preserve-pixel-size" {...props} />
}
