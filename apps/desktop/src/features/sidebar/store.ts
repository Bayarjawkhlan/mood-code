import { create } from 'zustand'
import { parseRemoteKey } from '@/features/environments/mirror'
import { NO_PROJECT } from '@/features/workspace/constants'
import type { Project } from '@/features/workspace/types'
import { isRecord, oneOf, parseList } from '@/lib/parse'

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
}

const BOT_ORDERS = ['recent', 'name', 'hand'] as const

export type BotOrder = (typeof BOT_ORDERS)[number]

export type RowsDialogTab = 'rows' | 'card'

// The project a dragged one would land beside.
export type ProjectMark = { id: string; side: 'before' | 'after' }

type RailStore = SavedRail & {
  // `<project key>/<bucket>` of the Settled and Snoozed groups that are open, and of those showing every row.
  openParked: ReadonlyArray<string>
  allParked: ReadonlyArray<string>
  projectMark: ProjectMark | null
  isCustomizing: boolean
  // The tab the Customize rows dialog is on; null while it is closed.
  rowsDialog: RowsDialogTab | null
  toggleProject: (key: string) => void
  toggleBranch: (key: string) => void
  toggleHidden: () => void
  setRemoteHidden: (projectId: string, hiddenAt: number | undefined) => void
  toggleParked: (key: string) => void
  showAllParked: (key: string) => void
  setCustomizing: (isCustomizing: boolean) => void
  setRowsDialog: (tab: RowsDialogTab | null) => void
  toggleBot: (botId: string) => void
  orderBots: (by: BotOrder) => void
  placeBots: (botIds: ReadonlyArray<string>) => void
  placeProjects: (projectIds: ReadonlyArray<string>) => void
  markProject: (mark: ProjectMark | null) => void
}

const toggled = (list: ReadonlyArray<string>, key: string) =>
  list.includes(key) ? list.filter((item) => item !== key) : [...list, key]

export const useRail = create<RailStore>()((set) => ({
  expandedProjects: [],
  foldedBranches: [],
  hiddenOpen: false,
  hiddenRemote: {},
  openBots: [],
  botsBy: 'recent',
  botsByHand: [],
  projectsByHand: [],
  openParked: [],
  allParked: [],
  projectMark: null,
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
  toggleParked: (key) =>
    set((state) => ({
      openParked: toggled(state.openParked, key),
      allParked: state.allParked.filter((item) => item !== key)
    })),
  showAllParked: (key) => set((state) => ({ allParked: [...state.allParked, key] })),
  setCustomizing: (isCustomizing) => set({ isCustomizing }),
  setRowsDialog: (rowsDialog) => set({ rowsDialog }),
  toggleBot: (botId) => set((state) => ({ openBots: toggled(state.openBots, botId) })),
  orderBots: (by) => set({ botsBy: by }),
  placeBots: (botIds) => set({ botsBy: 'hand', botsByHand: botIds }),
  placeProjects: (projectIds) => set({ projectsByHand: projectIds }),
  markProject: (projectMark) => set({ projectMark })
}))

export const PERSISTED_RAIL_KEYS = [
  'expandedProjects',
  'foldedBranches',
  'hiddenOpen',
  'hiddenRemote',
  'openBots',
  'botsBy',
  'botsByHand',
  'projectsByHand'
] as const

export const railSnapshot = (): SavedRail => {
  const { expandedProjects, foldedBranches, hiddenOpen, hiddenRemote, openBots, botsBy, botsByHand, projectsByHand } =
    useRail.getState()
  return { expandedProjects, foldedBranches, hiddenOpen, hiddenRemote, openBots, botsBy, botsByHand, projectsByHand }
}

const parseKeys = (raw: unknown, isKnown: (key: string) => boolean) => [
  ...new Set(parseList(raw, (key) => (typeof key === 'string' && isKnown(key) ? key : null)))
]

// Keys of removed projects are dropped. Remote projects are not loaded yet at launch, so theirs stay.
export const parseRail = (raw: unknown, projects: ReadonlyArray<Pick<Project, 'id'>>): SavedRail => {
  const stored = isRecord(raw) ? raw : {}
  const known = new Set<string>([NO_PROJECT, ...projects.map((project) => project.id)])
  const isProject = (key: string) => known.has(key) || parseRemoteKey(key) !== null
  const isBranch = (key: string) => {
    const at = key.indexOf('/')
    return at > 0 && isProject(key.slice(0, at))
  }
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
    projectsByHand: parseKeys(stored.projectsByHand, isProject)
  }
}

export const hydrateRail = (raw: unknown, projects: ReadonlyArray<Project>) =>
  useRail.setState(parseRail(raw, projects))
