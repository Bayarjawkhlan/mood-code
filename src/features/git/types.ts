// `ignored` never comes from git status here; the file tree uses it for `DirEntry.isIgnored`.
export type GitChange = 'modified' | 'added' | 'untracked' | 'renamed' | 'deleted' | 'ignored'

export type GitAction = 'commitPush' | 'commit' | 'push' | 'commitPushPr' | 'checkout' | 'branch' | 'files'

export type CommitPlan = { push: boolean; openPr: boolean }

export type CommitDraft = CommitPlan & { message: string }

export type ChangeGroup = 'staged' | 'unstaged'

export type ChangedFile = {
  path: string
  letter: string
  change: GitChange
  added: number | null
  removed: number | null
}
