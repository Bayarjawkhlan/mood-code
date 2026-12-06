import { FilesIcon, GitBranchIcon, PlayIcon, SearchIcon } from 'lucide-react'

import { FilesTab } from '@/features/files/components/files-tab'

import { GitTab, ScriptsTab, SearchTab } from './components/pending-tabs'

// Specs 0005 and 0006 replace the Search, Git and Scripts renders with their own tabs.
export const RIGHT_SIDEBAR_TABS = [
  { id: 'files', label: 'Files', icon: FilesIcon, render: FilesTab },
  { id: 'search', label: 'Search', icon: SearchIcon, render: SearchTab },
  { id: 'git', label: 'Git', icon: GitBranchIcon, render: GitTab },
  { id: 'scripts', label: 'Scripts', icon: PlayIcon, render: ScriptsTab }
] as const
