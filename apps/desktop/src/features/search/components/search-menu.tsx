import { Trans, useLingui } from '@lingui/react/macro'
import { useState } from 'react'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import type { ActiveLocation } from '@/features/workspace/types'
import { timeAgo, useDateFormat } from '@/lib/dates'
import { isIdeWindow } from '@/lib/window'
import { EllipsisVerticalIcon, ListIcon, ListTreeIcon, MessageSquareIcon, Undo2Icon } from 'lucide-react'
import { useSearch } from '../store'
import { loadRecent, recentLabel, sendToThread, undoReplacements } from '../utils'

export const SearchMenu = ({ location }: { location: ActiveLocation }) => {
  const { t } = useLingui()
  const view = useSearch((state) => state.view)
  const recent = useSearch((state) => state.recent)
  const hasResults = useSearch((state) => state.files.length > 0)
  const setView = useSearch((state) => state.setView)
  const setCollapsed = useSearch((state) => state.setCollapsed)
  useDateFormat()

  const [now, setNow] = useState(0)

  const { root } = location
  const handleCollapse = () => setCollapsed(new Set(useSearch.getState().files.map((file) => file.path)))

  const handleOpenChange = (open: boolean) => {
    if (!open) return
    setNow(Date.now())
    void loadRecent(root)
  }

  return (
    <DropdownMenu onOpenChange={handleOpenChange}>
      <DropdownMenuTrigger asChild>
        <button type='button' aria-label={t`More`} title={t`More`} className='icon-action size-6! focus-ring'>
          <EllipsisVerticalIcon />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align='end' className='w-72'>
        <DropdownMenuItem onSelect={() => setView(view === 'tree' ? 'list' : 'tree')}>
          {view === 'tree' ? <ListIcon /> : <ListTreeIcon />}
          {view === 'tree' ? <Trans>Show as a list</Trans> : <Trans>Show by folder</Trans>}
        </DropdownMenuItem>
        <DropdownMenuItem disabled={!hasResults} onSelect={handleCollapse}>
          <span className='size-4' />
          <Trans>Collapse all files</Trans>
        </DropdownMenuItem>
        {isIdeWindow ? null : (
          <DropdownMenuItem disabled={!hasResults} onSelect={() => sendToThread(location)}>
            <MessageSquareIcon />
            <Trans>Send to a thread…</Trans>
          </DropdownMenuItem>
        )}
        {recent.length > 0 ? (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuLabel>
              <Trans>Undo a replacement</Trans>
            </DropdownMenuLabel>
            <div className='max-h-60 overflow-y-auto'>
              {recent.map((edit) => (
                <DropdownMenuItem key={edit.id} onSelect={() => void undoReplacements(root, [edit.id])}>
                  <Undo2Icon />
                  <span className='min-w-0 flex-1 truncate' title={recentLabel(edit)}>
                    {recentLabel(edit)}
                  </span>
                  <span className='shrink-0 text-xs text-muted-foreground'>{timeAgo(edit.at, now)}</span>
                </DropdownMenuItem>
              ))}
            </div>
          </>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
