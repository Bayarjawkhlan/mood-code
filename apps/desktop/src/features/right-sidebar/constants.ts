import { msg } from '@lingui/core/macro'
import { FilesIcon, GitBranchIcon, PlayIcon, SearchIcon } from 'lucide-react'

import { FilesTab } from '@/features/files/components/files-tab'
import { GitTab } from '@/features/git/components/git-tab'
import { ScriptsTab } from '@/features/scripts/components/scripts-tab'
import { SearchTab } from '@/features/search/components/search-tab'

export const RIGHT_SIDEBAR_TABS = [
  { id: 'files', label: msg`Files`, icon: FilesIcon, render: FilesTab, command: 'view.files' },
  { id: 'search', label: msg`Search`, icon: SearchIcon, render: SearchTab, command: 'view.search' },
  { id: 'git', label: msg`Git`, icon: GitBranchIcon, render: GitTab, command: 'view.sourceControl' },
  { id: 'scripts', label: msg`Scripts`, icon: PlayIcon, render: ScriptsTab, command: 'view.scripts' }
] as const
