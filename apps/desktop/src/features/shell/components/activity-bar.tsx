import { plural } from '@lingui/core/macro'
import { useLingui } from '@lingui/react/macro'
import { useNavigate } from '@tanstack/react-router'
import { inboxCount } from '@/features/inbox/sections'
import { useInbox } from '@/features/inbox/utils'
import { PhoneAccessButton } from '@/features/remote/components/phone-access-button'
import { useSettingsDialog } from '@/features/settings/store'
import { IconTooltip } from '@/features/shortcuts/components/icon-button'
import { UpdateItem } from '@/features/updates/components/update-item'
import { openUsageDashboard } from '@/features/usage/utils'
import { useNow } from '@/hooks/use-now'
import { useTranslate } from '@/lib/i18n'
import { cn } from '@/lib/utils'
import { GaugeIcon, SettingsIcon } from 'lucide-react'
import { PAGES } from '../constants'
import { useLayout } from '../store'
import { openPage, useCurrentPage } from '../utils'
import { BarButton } from './bar-button'
import { MoreMenu } from './more-menu'

const INBOX_TICK_MS = 60_000

type Page = (typeof PAGES)[number]

export const ActivityBar = () => {
  const { t } = useLingui()

  return (
    <nav aria-label={t`Pages`} className='flex h-full w-12 shrink-0 flex-col items-center bg-sidebar pb-2'>
      <div data-tauri-drag-region='deep' className='h-11 w-full shrink-0' />
      <div className='flex flex-col items-center gap-1'>
        {PAGES.map((page) => (
          <PageButton key={page.id} page={page} />
        ))}
      </div>
      <div data-tauri-drag-region='deep' className='min-h-4 w-full flex-1' />
      <div className='flex flex-col items-center gap-1'>
        <UpdateItem />
        <MoreMenu />
        <PhoneAccessButton />
        <BarButton
          label={t`Usage`}
          command='usage.openDashboard'
          side='right'
          className='size-8'
          onClick={openUsageDashboard}
        >
          <GaugeIcon />
        </BarButton>
        <BarButton
          label={t`Settings`}
          command='general.settings'
          side='right'
          className='size-8'
          onClick={() => useSettingsDialog.getState().open()}
        >
          <SettingsIcon />
        </BarButton>
      </div>
    </nav>
  )
}

const PageButton = ({ page }: { page: Page }) => {
  const { t } = useLingui()
  const translate = useTranslate()
  const navigate = useNavigate()

  const current = useCurrentPage()
  const sidebarOpen = useLayout((state) => state.sidebarOpen)

  const isActive = current === page.id
  const togglesSidebar = isActive && page.path === null
  const label = translate(page.label)
  const Icon = page.icon
  return (
    <IconTooltip
      label={togglesSidebar ? (sidebarOpen ? t`Hide sidebar` : t`Show sidebar`) : label}
      command={togglesSidebar ? 'view.toggleSidebar' : page.command}
      side='right'
    >
      <button
        type='button'
        aria-current={isActive ? 'page' : undefined}
        onClick={() => openPage(page.id, navigate, { toggleSidebar: true })}
        className={cn(
          'relative flex size-8 items-center justify-center rounded-md text-muted-foreground focus-ring hover:bg-sidebar-accent hover:text-foreground [&_svg]:size-4.5',
          isActive && 'bg-sidebar-accent text-foreground'
        )}
      >
        <Icon />
        <span className='sr-only'>{label}</span>
        {page.id === 'inbox' ? <InboxBadge /> : null}
      </button>
    </IconTooltip>
  )
}

const InboxBadge = () => {
  const now = useNow(INBOX_TICK_MS)

  const count = inboxCount(useInbox(now))

  if (count === 0) return null

  return (
    <>
      <span className='sr-only'>
        {plural(count, { one: '# thread needs you or is unread', other: '# threads need you or are unread' })}
      </span>
      <span
        aria-hidden
        className={cn(
          'absolute -top-0.5 -right-0.5 flex h-3.5 min-w-3.5 items-center justify-center rounded-full bg-[#61afef] px-1 text-[9px] leading-none font-semibold text-white tabular-nums',
          count > 99 && 'px-0.5'
        )}
      >
        {count > 99 ? '99+' : count}
      </span>
    </>
  )
}
