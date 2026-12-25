// `ignored` never comes from git status here; the file tree uses it for `DirEntry.isIgnored`.
export type GitChange = 'modified' | 'added' | 'untracked' | 'renamed' | 'deleted' | 'ignored'

// What happens after the commit: nothing, a push, or a push and a pull request.
export type CommitPlan = 'commit' | 'commitPush' | 'createPr'

export type GitAction =
  | CommitPlan
  | 'push'
  | 'amend'
  | 'generate'
  | 'checkout'
  | 'branch'
  | 'init'
  | 'files'
  | 'continue'
  | 'cancel'

// `step` is the button text while the action runs ("Pushing…").
export type GitBusy = { action: GitAction; step: string | null }

export type CommitDraft = { plan: CommitPlan; message: string }

export type BranchGuard = { plan: CommitPlan; branch: string }

export type ChangeGroup = 'staged' | 'unstaged'

export type ChangedFile = { path: string; letter: string; change: GitChange }

// Where a local branch is checked out, seen from the folder the list is for.
export type BranchPlace = 'here' | 'projectFolder' | 'otherWorktree' | null
