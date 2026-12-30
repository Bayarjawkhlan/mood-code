import { create } from 'zustand'
import { parseRemoteKey } from '@/features/environments/mirror'
import { NO_PROJECT } from '@/features/workspace/constants'
import type { MadeWorktree, Project, Thread } from '@/features/workspace/types'
import { isRecord, oneOf, parseList } from '@/lib/parse'
import { NO_PIN_ORDER, keyOfPin, parsePinOrder, parseWorktreePins } from './pins'
import type { PinOrder, WorktreePin } from './pins'

type SavedRail = {
  expandedProjects: ReadonlyArray<string>
  // Keys from `branchKey`; a branch row is open until it is folded.
  foldedBranches: ReadonlyArray<string>
  hiddenOpen: boolean
  // Remote projects are mirrored, not saved, so when this Mac hid one is kept here by project id.
  hiddenRemote: Readonly<Record<string, number>>
  // Bot ids: the ones showing their chats and workers, and the owner's own order.
  openBots: ReadonlyArray<string>
  botsBy: BotOrder
  botsByHand: ReadonlyArray<string>
  // Project ids in the owner's own order, for `projectOrder` 'hand'.
  projectsByHand: ReadonlyArray<string>
  // Pinned threads carry `pinnedAt` themselves.
  pinnedWorktrees: ReadonlyArray<WorktreePin>
  pinOrder: PinOrder
  settledOpen: boolean
  musicOpen: boolean
  foldedSections: ReadonlyArray<SectionId>
}

const SECTION_IDS = ['bots', 'pinned', 'projects'] as const

export type SectionId = (typeof SECTION_IDS)[number]

const BOT_ORDERS = ['recent', 'name', 'hand'] as const

export type BotOrder = (typeof BOT_ORDERS)[number]

export type RowsDialogTab = 'rows' | 'card'

// The row a dragged one would land beside.
export type DropMark = { id: string; side: 'before' | 'after' }

type RailStore = SavedRail & {
  // Project keys whose Snoozed group is open, and of those showing every row.
  openSnoozed: ReadonlyArray<string>
  allSnoozed: ReadonlyArray<string>
  // Sections that show every row, not only the first ones.
  wholeSections: ReadonlyArray<SectionId>
  projectMark: DropMark | null
  pinMark: DropMark | null
  isCustomizing: boolean
  // The tab the Customize rows dialog is on; null while it is closed.
  rowsDialog: RowsDialogTab | null
  toggleProject: (key: string) => void
  toggleBranch: (key: string) => void
  toggleHidden: () => void
  setRemoteHidden: (projectId: string, hiddenAt: number | undefined) => void
  toggleSnoozed: (key: string) => void
  showAllSnoozed: (key: string) => void
  toggleSettled: () => void
  toggleMusic: () => void
  toggleSection: (id: SectionId) => void
  showWholeSection: (id: SectionId) => void
  setCustomizing: (isCustomizing: boolean) => void
  setRowsDialog: (tab: RowsDialogTab | null) => void
  toggleBot: (botId: string) => void
  orderBots: (by: BotOrder) => void
  placeBots: (botIds: ReadonlyArray<string>) => void
  placeProjects: (projectIds: ReadonlyArray<string>) => void
  markProject: (mark: DropMark | null) => void
  pinWorktree: (projectId: string, worktree: MadeWorktree | null) => void
  unpinWorktree: (projectId: string, worktree: MadeWorktree | null) => void
  // For a worktree that is gone; `target` is its root or its folder.
  dropWorktreePin: (target: string) => void
  placePins: (keys: ReadonlyArray<string>) => void
  markPin: (mark: DropMark | null) => void
}

const toggled = <T extends string>(list: ReadonlyArray<T>, key: T) =>
  list.includes(key) ? list.filter((item) => item !== key) : [...list, key]

const withoutPin = (pins: ReadonlyArray<WorktreePin>, key: string) => pins.filter((pin) => keyOfPin(pin) !== key)

const isPinOf = ({ worktree }: WorktreePin, target: string) =>
  worktree !== null && (worktree.root === target || worktree.path === target)

export const useRail = create<RailStore>()((set) => ({
  expandedProjects: [],
  foldedBranches: [],
  hiddenOpen: false,
  hiddenRemote: {},
  openBots: [],
  botsBy: 'recent',
  botsByHand: [],
  projectsByHand: [],
  pinnedWorktrees: [],
  pinOrder: NO_PIN_ORDER,
  settledOpen: true,
  musicOpen: false,
  foldedSections: [],
  openSnoozed: [],
  allSnoozed: [],
  wholeSections: [],
  projectMark: null,
  pinMark: null,
  isCustomizing: false,
  rowsDialog: null,
  toggleProject: (key) => set((state) => ({ expandedProjects: toggled(state.expandedProjects, key) })),
  toggleBranch: (key) => set((state) => ({ foldedBranches: toggled(state.foldedBranches, key) })),
  toggleHidden: () => set((state) => ({ hiddenOpen: !state.hiddenOpen })),
  setRemoteHidden: (projectId, hiddenAt) =>
    set((state) => {
      const { [projectId]: _before, ...rest } = state.hiddenRemote
      return { hiddenRemote: hiddenAt === undefined ? rest : { ...rest, [projectId]: hiddenAt } }
    }),
  toggleSnoozed: (key) =>
    set((state) => ({
      openSnoozed: toggled(state.openSnoozed, key),
      allSnoozed: state.allSnoozed.filter((item) => item !== key)
    })),
  showAllSnoozed: (key) => set((state) => ({ allSnoozed: [...state.allSnoozed, key] })),
  toggleSettled: () => set((state) => ({ settledOpen: !state.settledOpen })),
  toggleMusic: () => set((state) => ({ musicOpen: !state.musicOpen })),
  toggleSection: (id) =>
    set((state) => ({
      foldedSections: toggled(state.foldedSections, id),
      wholeSections: state.wholeSections.filter((item) => item !== id)
    })),
  showWholeSection: (id) =>
    set((state) => ({
      foldedSections: state.foldedSections.filter((item) => item !== id),
      wholeSections: [...state.wholeSections.filter((item) => item !== id), id]
    })),
  setCustomizing: (isCustomizing) => set({ isCustomizing }),
  setRowsDialog: (rowsDialog) => set({ rowsDialog }),
  toggleBot: (botId) => set((state) => ({ openBots: toggled(state.openBots, botId) })),
  orderBots: (by) => set({ botsBy: by }),
  placeBots: (botIds) => set({ botsBy: 'hand', botsByHand: botIds }),
  placeProjects: (projectIds) => set({ projectsByHand: projectIds }),
  markProject: (projectMark) => set({ projectMark }),
  pinWorktree: (projectId, worktree) =>
    set((state) => ({
      pinnedWorktrees: [
        ...withoutPin(state.pinnedWorktrees, keyOfPin({ projectId, worktree })),
        { projectId, worktree, pinnedAt: Date.now() }
      ]
    })),
  unpinWorktree: (projectId, worktree) =>
    set((state) => ({ pinnedWorktrees: withoutPin(state.pinnedWorktrees, keyOfPin({ projectId, worktree })) })),
  dropWorktreePin: (target) =>
    set((state) =>
      state.pinnedWorktrees.some((pin) => isPinOf(pin, target))
        ? { pinnedWorktrees: state.pinnedWorktrees.filter((pin) => !isPinOf(pin, target)) }
        : state
    ),
  placePins: (keys) => set({ pinOrder: { keys, at: Date.now() } }),
  markPin: (pinMark) => set({ pinMark })
}))

export const isWorktreePinned = (target: string) =>
  useRail.getState().pinnedWorktrees.some((pin) => isPinOf(pin, target))

export const PERSISTED_RAIL_KEYS = [
  'expandedProjects',
  'foldedBranches',
  'hiddenOpen',
  'hiddenRemote',
  'openBots',
  'botsBy',
  'botsByHand',
  'projectsByHand',
  'pinnedWorktrees',
  'pinOrder',
  'settledOpen',
  'musicOpen',
  'foldedSections'
] as const

export const railSnapshot = (): SavedRail => {
  const { expandedProjects, foldedBranches, hiddenOpen, hiddenRemote, openBots, botsBy, botsByHand, projectsByHand } =
    useRail.getState()
  const { pinnedWorktrees, pinOrder, settledOpen, musicOpen, foldedSections } = useRail.getState()
  return {
    expandedProjects,
    foldedBranches,
    hiddenOpen,
    hiddenRemote,
    openBots,
    botsBy,
    botsByHand,
    projectsByHand,
    pinnedWorktrees,
    pinOrder,
    settledOpen,
    musicOpen,
    foldedSections
  }
}

const parseKeys = (raw: unknown, isKnown: (key: string) => boolean) => [
  ...new Set(parseList(raw, (key) => (typeof key === 'string' && isKnown(key) ? key : null)))
]

// Keys of removed projects are dropped. Remote projects are not loaded yet at launch, so theirs stay.
export const parseRail = (
  raw: unknown,
  projects: ReadonlyArray<Pick<Project, 'id'>>,
  threads: ReadonlyArray<Pick<Thread, 'id'>>
): SavedRail => {
  const stored = isRecord(raw) ? raw : {}
  const projectIds = new Set<string>(projects.map((project) => project.id))
  const known = new Set([NO_PROJECT, ...projectIds])
  const isProject = (key: string) => known.has(key) || parseRemoteKey(key) !== null
  const isBranch = (key: string) => {
    const at = key.indexOf('/')
    return at > 0 && isProject(key.slice(0, at))
  }
  const pinnedWorktrees = parseWorktreePins(stored.pinnedWorktrees, projectIds)
  const hidden = isRecord(stored.hiddenRemote) ? Object.entries(stored.hiddenRemote) : []
  return {
    expandedProjects: parseKeys(stored.expandedProjects, isProject),
    foldedBranches: parseKeys(stored.foldedBranches, isBranch),
    hiddenOpen: stored.hiddenOpen === true,
    hiddenRemote: Object.fromEntries(
      hidden.filter(
        (entry): entry is [string, number] =>
          parseRemoteKey(entry[0]) !== null && typeof entry[1] === 'number' && Number.isFinite(entry[1])
      )
    ),
    // Bots load after this, so ids of deleted ones cannot be told apart yet.
    openBots: parseKeys(stored.openBots, () => true),
    botsBy: oneOf(stored.botsBy, BOT_ORDERS, 'recent'),
    botsByHand: parseKeys(stored.botsByHand, () => true),
    projectsByHand: parseKeys(stored.projectsByHand, isProject),
    pinnedWorktrees,
    pinOrder: parsePinOrder(stored.pinOrder, new Set(threads.map((thread) => thread.id)), pinnedWorktrees),
    settledOpen: stored.settledOpen !== false,
    musicOpen: stored.musicOpen === true,
    foldedSections: SECTION_IDS.filter(
      (id) => Array.isArray(stored.foldedSections) && stored.foldedSections.includes(id)
    )
  }
}

export const hydrateRail = (raw: unknown, projects: ReadonlyArray<Project>, threads: ReadonlyArray<Thread>) =>
  useRail.setState(parseRail(raw, projects, threads))
