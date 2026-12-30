import { useLingui } from '@lingui/react/macro'
import { useNavigate } from '@tanstack/react-router'
import { StatusRing } from '@/components/status-ring'
import type { RingState } from '@/components/status-ring'
import { ScrollArea } from '@/components/ui/scroll-area'
import { useInbox } from '@/features/inbox/utils'
import { MusicBlock, MusicButton } from '@/features/music/components/music-block'
import { useNewThread } from '@/features/new-thread/store'
import { ContinueSetup } from '@/features/setup/components/continue-setup'
import { BarButton } from '@/features/shell/components/bar-button'
import { useLayout } from '@/features/shell/store'
import { ComboKeys } from '@/features/shortcuts/components/combo-keys'
import { IconTooltip } from '@/features/shortcuts/components/icon-button'
import { useCommandKeys } from '@/features/shortcuts/store'
import { ProjectAvatar } from '@/features/workspace/components/project-avatar'
import { useWorkspace } from '@/features/workspace/store'
import type { Project } from '@/features/workspace/types'
import { useNow } from '@/hooks/use-now'
import { PlusIcon, SearchIcon, XIcon } from 'lucide-react'
import { projectTiles } from '../groups'
import { useRailOrder } from '../use-rail-order'
import { focusRailSearch } from '../utils'
import { CustomizeSidebarDialog } from './customize-sidebar-dialog'
import { HiddenProjects } from './hidden-projects'
import { BotTiles, RailBots } from './rail-bots'
import { Computers, FooterButtons, UsageMeter } from './rail-footer'
import { RailFrame } from './rail-frame'
import { RailLists } from './rail-lists'
import { RailNav } from './rail-nav'
import { SettledList } from './settled-list'
import { ThreadRowsDialog } from './thread-rows-dialog'

const NOW_TICK_MS = 30_000

export const Rail = ({ pageMin }: { pageMin: number }) => {
  const sidebarOpen = useLayout((state) => state.sidebarOpen)
  const now = useNow(NOW_TICK_MS)

  return (
    <>
      {sidebarOpen ? (
        <RailFrame pageMin={pageMin}>
          <ExpandedRail now={now} />
        </RailFrame>
      ) : (
        <CollapsedRail now={now} />
      )}
      <CustomizeSidebarDialog />
      <ThreadRowsDialog now={now} />
    </>
  )
}

const ExpandedRail = ({ now }: { now: number }) => {
  const { t } = useLingui()
  const openNewThread = useNewThread((state) => state.open)

  return (
    <div className='[container-type:size] flex min-h-0 flex-1 flex-col'>
      <div className='flex shrink-0 items-center gap-1.5 p-2'>
        <RailSearch />
        <IconTooltip label={t`New thread`} command='thread.new'>
          <button
            type='button'
            data-tour='new-thread'
            aria-label={t`New thread`}
            onClick={() => openNewThread()}
            className='flex size-7 shrink-0 items-center justify-center rounded-[3px] border border-line text-fg2 focus-ring hover:bg-raise hover:text-foreground [&_svg]:size-4'
          >
            <PlusIcon />
          </button>
        </IconTooltip>
      </div>
      <ScrollArea className='min-h-0 flex-1 [&_[data-slot=scroll-area-viewport]>div]:block!'>
        <div className='flex flex-col gap-4 px-2 pb-3'>
          <RailNav now={now} isCollapsed={false} />
          <MusicBlock place='pages' />
          <RailBots now={now} />
          <RailLists now={now} />
        </div>
      </ScrollArea>
      <MusicBlock place='settled' />
      <div className='flex max-h-[50cqh] shrink-0 flex-col'>
        <SettledList now={now} />
        <HiddenProjects now={now} />
      </div>
      <MusicBlock place='footer' />
      <div className='flex shrink-0 flex-col gap-1 border-t border-line px-2 pt-2 pb-1.5'>
        <ContinueSetup isCollapsed={false} />
        <Computers now={now} />
        <UsageMeter />
        <FooterButtons isCollapsed={false} />
      </div>
    </div>
  )
}

const RailSearch = () => {
  const { t } = useLingui()
  const search = useWorkspace((state) => state.search)
  const setSearch = useWorkspace((state) => state.setSearch)
  const searchKeys = useCommandKeys('view.searchThreads')

  const handleKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== 'Escape') return
    setSearch('')
    event.currentTarget.blur()
  }

  return (
    <div className='relative min-w-0 flex-1'>
      <SearchIcon className='pointer-events-none absolute top-1/2 left-2 size-3.5 -translate-y-1/2 text-muted-foreground' />
      <input
        data-rail-search
        value={search}
        onChange={(event) => setSearch(event.target.value)}
        onKeyDown={handleKeyDown}
        placeholder={t`Search`}
        aria-label={t`Search threads`}
        className='h-7 w-full input-field rounded-[3px] pr-8 pl-7 text-[13px]'
      />
      {search ? (
        <IconTooltip label={t`Clear search`}>
          <button
            type='button'
            aria-label={t`Clear search`}
            onClick={() => setSearch('')}
            className='absolute top-1/2 right-1 icon-action -translate-y-1/2'
          >
            <XIcon />
          </button>
        </IconTooltip>
      ) : searchKeys ? (
        <span className='pointer-events-none absolute top-1/2 right-2 -translate-y-1/2 text-muted-foreground'>
          <ComboKeys combo={searchKeys} />
        </span>
      ) : null}
    </div>
  )
}

const CollapsedRail = ({ now }: { now: number }) => {
  const { t } = useLingui()
  const openNewThread = useNewThread((state) => state.open)
  const threads = useWorkspace((state) => state.threads)
  const projects = useWorkspace((state) => state.projects)
  const order = useRailOrder()

  const tiles = projectTiles(threads, projects, now, order)
  return (
    <aside
      aria-label={t`Sidebar`}
      className='flex h-full w-12 shrink-0 flex-col items-center border-r border-line bg-rail text-sidebar-foreground'
    >
      <div className='flex shrink-0 flex-col items-center gap-1 py-2'>
        <BarButton
          label={t`Search threads`}
          command='view.searchThreads'
          side='right'
          className='size-8'
          onClick={focusRailSearch}
        >
          <SearchIcon />
        </BarButton>
        <BarButton
          data-tour='new-thread'
          label={t`New thread`}
          command='thread.new'
          side='right'
          className='size-8'
          onClick={() => openNewThread()}
        >
          <PlusIcon />
        </BarButton>
      </div>
      <RailNav now={now} isCollapsed />
      <span aria-hidden className='my-2 h-px w-6 shrink-0 bg-line' />
      <ScrollArea className='min-h-0 w-full flex-1'>
        <div className='flex flex-col items-center gap-1 pb-2'>
          <BotTiles />
          <div data-tour='projects' className='flex flex-col items-center gap-1'>
            {tiles.map(({ project, threadId }) => (
              <ProjectTile key={project.id} project={project} threadId={threadId} now={now} />
            ))}
          </div>
        </div>
      </ScrollArea>
      <div className='flex shrink-0 flex-col items-center border-t border-line py-1.5'>
        <MusicButton />
        <ContinueSetup isCollapsed />
        <FooterButtons isCollapsed />
      </div>
    </aside>
  )
}

type ProjectTileProps = { project: Project; threadId: string | null; now: number }

const ProjectTile = ({ project, threadId, now }: ProjectTileProps) => {
  const navigate = useNavigate()

  const inbox = useInbox(now)
  const openNewThread = useNewThread((state) => state.open)

  const handleClick = () => {
    if (threadId === null) openNewThread(project.id)
    else void navigate({ to: '/threads/$threadId', params: { threadId } })
  }

  const inProject = (entries: typeof inbox.needsYou) => entries.some((entry) => entry.thread.projectId === project.id)
  const ring: RingState | null = inProject(inbox.needsYou)
    ? 'needsYou'
    : inProject(inbox.working)
      ? 'working'
      : inProject(inbox.unread)
        ? 'doneUnread'
        : null
  return (
    <IconTooltip label={project.name} side='right'>
      <button
        type='button'
        aria-label={project.name}
        onClick={handleClick}
        className='relative flex size-8 items-center justify-center rounded-[3px] focus-ring hover:bg-raise'
      >
        <ProjectAvatar project={project} size='md' />
        {ring ? (
          <span className='absolute -right-0.5 -bottom-0.5 rounded-full bg-rail'>
            <StatusRing state={ring} className='size-3' />
          </span>
        ) : null}
      </button>
    </IconTooltip>
  )
}
