import { useState } from 'react'
import type { PanelProps } from 'react-resizable-panels'

import { ResizablePanel } from '@/components/ui/resizable'

import { useLayout } from '../store'

type RememberedPanelProps = Omit<PanelProps, 'defaultSize' | 'onResize'> & {
  sizeKey: 'sidebarWidth' | 'editorWidth' | 'terminalHeight' | 'rightSidebarWidth'
}

export const RememberedPanel = ({ sizeKey, ...props }: RememberedPanelProps) => {
  // Read once per mount: the library re-registers a panel whose defaultSize changes, which cancels a drag in progress.
  const [defaultSize] = useState(() => useLayout.getState()[sizeKey])

  return <ResizablePanel defaultSize={defaultSize} groupResizeBehavior="preserve-pixel-size" {...props} />
}
