import { Trans, useLingui } from '@lingui/react/macro'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { useSettings } from '@/features/settings/store'
import { IconTooltip } from '@/features/shortcuts/components/icon-button'
import { useTranslate } from '@/lib/i18n'
import { ArrowDownIcon, ArrowUpIcon, PinIcon, PinOffIcon } from 'lucide-react'
import { DEFAULT_SIDEBAR_ITEMS, moveItem, pinnedItems, setItemPinned, unpinnedItems } from '../nav'
import { useRail } from '../store'
import type { NavItemId } from '../types'
import { navItemOf, updateSidebarItems } from '../utils'

export const CustomizeSidebarDialog = () => {
  const items = useSettings((state) => state.sidebarItems)
  const isOpen = useRail((state) => state.isCustomizing)
  const setOpen = useRail((state) => state.setCustomizing)

  const pinned = pinnedItems(items)
  const unpinned = unpinnedItems(items)
  return (
    <Dialog open={isOpen} onOpenChange={setOpen}>
      <DialogContent className='sm:max-w-md'>
        <DialogHeader>
          <DialogTitle>
            <Trans>Customize sidebar</Trans>
          </DialogTitle>
          <DialogDescription>
            <Trans>Pick the pages the sidebar shows and their order. The rest are under More.</Trans>
          </DialogDescription>
        </DialogHeader>
        <section className='flex flex-col gap-1'>
          <h3 className='px-1 label'>
            <Trans>In the sidebar</Trans>
          </h3>
          <ul className='flex flex-col'>
            {pinned.map((id, index) => (
              <ItemRow key={id} id={id} isPinned canMoveUp={index > 0} canMoveDown={index < pinned.length - 1} />
            ))}
          </ul>
        </section>
        <section className='flex flex-col gap-1'>
          <h3 className='px-1 label'>
            <Trans>Under More</Trans>
          </h3>
          {unpinned.length === 0 ? (
            <p className='px-1 text-[13px] text-muted-foreground'>
              <Trans>Every item is in the sidebar.</Trans>
            </p>
          ) : (
            <ul className='flex flex-col'>
              {unpinned.map((id) => (
                <ItemRow key={id} id={id} isPinned={false} canMoveUp={false} canMoveDown={false} />
              ))}
            </ul>
          )}
        </section>
        <DialogFooter>
          <Button variant='ghost' onClick={() => updateSidebarItems(() => [...DEFAULT_SIDEBAR_ITEMS])}>
            <Trans>Reset to default</Trans>
          </Button>
          <Button onClick={() => setOpen(false)}>
            <Trans>Done</Trans>
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

type ItemRowProps = { id: NavItemId; isPinned: boolean; canMoveUp: boolean; canMoveDown: boolean }

const ItemRow = ({ id, isPinned, canMoveUp, canMoveDown }: ItemRowProps) => {
  const { t } = useLingui()
  const translate = useTranslate()

  const item = navItemOf(id)
  const Icon = item.icon
  const label = translate(item.label)
  return (
    <li className='flex h-9 items-center gap-2.5 rounded-[3px] px-1 hover:bg-raise/60'>
      <Icon aria-hidden className='size-4 shrink-0 text-fg2' />
      <span className='min-w-0 flex-1 truncate text-[13px]'>{label}</span>
      {isPinned ? (
        <>
          <RowButton label={t`Move ${label} up`} disabled={!canMoveUp} onClick={() => moveBy(id, -1)}>
            <ArrowUpIcon />
          </RowButton>
          <RowButton label={t`Move ${label} down`} disabled={!canMoveDown} onClick={() => moveBy(id, 1)}>
            <ArrowDownIcon />
          </RowButton>
        </>
      ) : null}
      <RowButton
        label={isPinned ? t`Unpin ${label}` : t`Pin ${label}`}
        onClick={() => updateSidebarItems((list) => setItemPinned(list, id, !isPinned))}
      >
        {isPinned ? <PinOffIcon /> : <PinIcon />}
      </RowButton>
    </li>
  )
}

const moveBy = (id: NavItemId, by: -1 | 1) => updateSidebarItems((list) => moveItem(list, id, by))

type RowButtonProps = { label: string; disabled?: boolean; onClick: () => void; children: React.ReactNode }

const RowButton = ({ label, disabled, onClick, children }: RowButtonProps) => (
  <IconTooltip label={label}>
    <span className='inline-flex'>
      <button
        type='button'
        aria-label={label}
        disabled={disabled}
        onClick={onClick}
        className='icon-action size-7 disabled:pointer-events-none disabled:opacity-40 [&>svg]:size-4'
      >
        {children}
      </button>
    </span>
  </IconTooltip>
)
