import { useLingui } from '@lingui/react/macro'
import { FilePlusIcon, FolderPlusIcon, ListCollapseIcon, RefreshCwIcon } from 'lucide-react'

import { ScrollArea } from '@/components/ui/scroll-area'
import { IconTooltip } from '@/features/shortcuts/components/icon-button'
import type { ActiveLocation } from '@/features/workspace/types'

import { useFiles } from '../store'
import { startDraft, useSelectedPath } from '../utils'
import { FileTree } from './file-tree'

type HeaderButtonProps = { label: string; onClick: () => void; children: React.ReactNode }

const HeaderButton = ({ label, onClick, children }: HeaderButtonProps) => (
  <IconTooltip label={label}>
    <button type="button" aria-label={label} onClick={onClick} className="icon-action size-6! focus-ring">
      {children}
    </button>
  </IconTooltip>
)

export const FilesTab = ({ location }: { location: ActiveLocation }) => {
  const { t } = useLingui()
  const refresh = useFiles((state) => state.refreshLoaded)
  const collapseAll = useFiles((state) => state.collapseAll)
  const selectedPath = useSelectedPath()

  return (
    <div className="group/files flex min-h-0 flex-1 flex-col">
      <div className="flex h-7 shrink-0 items-center gap-1 pr-1.5 pl-3">
        <span
          title={location.root}
          className="min-w-0 flex-1 truncate text-[11px] font-semibold tracking-wide text-muted-foreground uppercase"
        >
          {location.name}
        </span>
        <div className="flex items-center gap-0.5 opacity-0 group-focus-within/files:opacity-100 group-hover/files:opacity-100">
          <HeaderButton label={t`New File`} onClick={() => startDraft(location.root, selectedPath, 'file')}>
            <FilePlusIcon />
          </HeaderButton>
          <HeaderButton label={t`New Folder`} onClick={() => startDraft(location.root, selectedPath, 'dir')}>
            <FolderPlusIcon />
          </HeaderButton>
          <HeaderButton label={t`Refresh`} onClick={() => void refresh()}>
            <RefreshCwIcon />
          </HeaderButton>
          <HeaderButton label={t`Collapse folders`} onClick={collapseAll}>
            <ListCollapseIcon />
          </HeaderButton>
        </div>
      </div>
      <ScrollArea className="min-h-0 flex-1 [&_[data-slot=scroll-area-viewport]>div]:block!">
        <FileTree key={location.key} root={location.root} name={location.name} />
      </ScrollArea>
    </div>
  )
}
