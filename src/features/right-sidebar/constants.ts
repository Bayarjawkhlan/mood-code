import { FilesIcon, GitBranchIcon, PlayIcon, SearchIcon } from 'lucide-react'

import { FilesTab } from '@/features/files/components/files-tab'
import { GitTab } from '@/features/git/components/git-tab'
import { ScriptsTab } from '@/features/scripts/components/scripts-tab'
import { SearchTab } from '@/features/search/components/search-tab'

export const RIGHT_SIDEBAR_TABS = [
  { id: 'files', label: 'Files', icon: FilesIcon, render: FilesTab, command: 'view.files' },
  { id: 'search', label: 'Search', icon: SearchIcon, render: SearchTab, command: 'view.search' },
  { id: 'git', label: 'Git', icon: GitBranchIcon, render: GitTab, command: 'view.sourceControl' },
  { id: 'scripts', label: 'Scripts', icon: PlayIcon, render: ScriptsTab, command: 'view.scripts' }
] as const
