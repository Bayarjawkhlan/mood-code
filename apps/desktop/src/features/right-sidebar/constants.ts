import { msg } from '@lingui/core/macro'
import { FilesTab } from '@/features/files/components/files-tab'
import { GitTab } from '@/features/git/components/git-tab'
import { ProblemsTab } from '@/features/problems/components/problems-tab'
import { ScriptsTab } from '@/features/scripts/components/scripts-tab'
import { SearchTab } from '@/features/search/components/search-tab'
import { OutlineTab } from '@/features/symbols/components/outline-tab'
import { FilesIcon, GitBranchIcon, ListTreeIcon, PlayIcon, SearchIcon, TriangleAlertIcon } from 'lucide-react'

export const RIGHT_SIDEBAR_TABS = [
  { id: 'files', label: msg`Files`, icon: FilesIcon, render: FilesTab, command: 'view.files' },
  { id: 'search', label: msg`Search`, icon: SearchIcon, render: SearchTab, command: 'view.search' },
  { id: 'outline', label: msg`Outline`, icon: ListTreeIcon, render: OutlineTab, command: 'view.outline' },
  {
    id: 'problems',
    label: msg`Problems`,
    icon: TriangleAlertIcon,
    render: ProblemsTab,
    command: 'view.problems'
  },
  { id: 'git', label: msg`Git`, icon: GitBranchIcon, render: GitTab, command: 'view.sourceControl' },
  { id: 'scripts', label: msg`Scripts`, icon: PlayIcon, render: ScriptsTab, command: 'view.scripts' }
] as const
