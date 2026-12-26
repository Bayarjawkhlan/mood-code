import type * as Ipc from '@/lib/ipc'

// Git as far as landing needs it, for tests: commits with their files, branches, worktrees and one checkout.

type Files = Readonly<Record<string, string>>

type Commit = { id: string; parents: ReadonlyArray<string>; files: Files }

type Worktree = { branch: string; files: Files }

const treeOf = (files: Files) =>
  `tree:${JSON.stringify(Object.entries(files).toSorted(([a], [b]) => (a < b ? -1 : 1)))}`

export class FakeGit {
  commits = new Map<string, Commit>()
  branches = new Map<string, string>()
  worktrees = new Map<string, Worktree>()
  // The branch in the project's own folder, and whether something there is not committed.
  checkout: { branch: string | null; isDirty: boolean } = { branch: 'main', isDirty: false }
  // The commit whose files are in that folder when a move was cut off before its branch followed.
  halfMoved: string | null = null
  // A rebase or a lock in that folder.
  isBusy = false
  remote = new Map<string, string>()
  risks: (files: ReadonlyArray<string>) => Array<Ipc.JobRisk> = () => []
  inputs: (files: ReadonlyArray<string>) => Array<Ipc.CheckInput> = () => []
  // Each time a branch other than a job's own was moved.
  moves: Array<{ branch: string; from: string; to: string }> = []
  count = 0

  constructor(files: Files) {
    this.branches.set('main', this.add([], files))
  }

  add(parents: ReadonlyArray<string>, files: Files) {
    this.count += 1
    const id = `c${this.count}`
    this.commits.set(id, { id, parents, files })
    return id
  }

  get(id: string) {
    const commit = this.commits.get(id)
    if (!commit) throw new Error(`No commit ${id}`)
    return commit
  }

  tip(branch: string) {
    const id = this.branches.get(branch)
    if (id === undefined) throw new Error(`No branch ${branch}`)
    return id
  }

  filesOn(branch: string) {
    return this.get(this.tip(branch)).files
  }

  ancestors(id: string) {
    const seen = new Set<string>()
    const left = [id]
    for (let next = left.pop(); next !== undefined; next = left.pop()) {
      if (seen.has(next)) continue
      seen.add(next)
      left.push(...this.get(next).parents)
    }
    return seen
  }

  holds(id: string, commit: string) {
    return this.ancestors(id).has(commit)
  }

  // The last one made is the closest: a commit is always newer than its parents.
  mergeBase(a: string, b: string) {
    const others = this.ancestors(b)
    const common = [...this.ancestors(a)].filter((id) => others.has(id))
    return common.toSorted((x, y) => Number(y.slice(1)) - Number(x.slice(1)))[0] ?? ''
  }

  merged(ours: string, theirs: string) {
    const base = this.get(this.mergeBase(ours, theirs)).files
    const [mine, other] = [this.get(ours).files, this.get(theirs).files]
    const files: Record<string, string> = {}
    const conflicts: Array<string> = []
    for (const path of new Set([...Object.keys(mine), ...Object.keys(other), ...Object.keys(base)])) {
      const isMineNew = mine[path] !== base[path]
      const isOtherNew = other[path] !== base[path]
      if (isMineNew && isOtherNew && mine[path] !== other[path]) conflicts.push(path)
      const text = isMineNew ? mine[path] : other[path]
      if (text !== undefined) files[path] = text
    }
    return { files, conflicts }
  }

  // The owner commits on a branch.
  commitOn(branch: string, files: Files) {
    this.branches.set(branch, this.add([this.tip(branch)], { ...this.filesOn(branch), ...files }))
  }

  worktree(path: string) {
    const found = this.worktrees.get(path)
    if (!found) throw new Error(`No worktree ${path}`)
    return found
  }

  write(path: string, files: Files) {
    const found = this.worktree(path)
    this.worktrees.set(path, { ...found, files: { ...found.files, ...files } })
  }

  private look(worktree: string | null, branch: string, target: string, start: string | null): Ipc.LandLook {
    const commit = this.branches.get(branch) ?? null
    const onto = this.branches.get(target) ?? null
    const found: Ipc.LandLook = {
      target: onto,
      commit,
      tree: commit && treeOf(this.get(commit).files),
      uncommitted: worktree === null ? null : 0,
      behind: 0,
      ahead: 0,
      conflicts: [],
      isLanded: false,
      isStartCurrent: false,
      foreign: 0,
      others: null,
      checkout: this.checkout.branch === target ? '/code/p1' : null,
      obstacle: this.obstacle(target)
    }
    if (commit === null || onto === null) return found
    const [ours, theirs] = [this.ancestors(commit), this.ancestors(onto)]
    const behind = [...theirs].filter((id) => !ours.has(id)).length
    const ahead = [...ours].filter((id) => !theirs.has(id)).length
    return {
      ...found,
      behind,
      ahead,
      isLanded: ahead === 0,
      isStartCurrent: start === onto && this.holds(commit, onto),
      foreign: start === null ? 0 : [...ours].filter((id) => !theirs.has(id) && this.holds(start, id)).length,
      conflicts: behind > 0 && ahead > 0 ? this.merged(commit, onto).conflicts : []
    }
  }

  private others({ target: onto, commit }: Ipc.LandLook, target: string, base: string | null): Ipc.LandOthers | null {
    if (onto === null || commit === null) return null
    const there = this.remoteTip(target)
    const refs = [
      ...(there === undefined ? [] : [{ name: `origin/${target}`, id: there, isOnBase: false }]),
      ...(base === null ? [] : [{ name: base, id: this.tip(base), isOnBase: true }])
    ]
    for (const { name, id, isOnBase } of refs) {
      const tip = this.mergeBase(commit, id)
      if (tip === '' || this.holds(onto, tip)) continue
      const count = [...this.ancestors(tip)].filter((one) => !this.holds(onto, one)).length
      return { name, count, tip, canForward: this.holds(tip, onto), isOnBase }
    }
    return null
  }

  private obstacle(target: string): Ipc.LandObstacle | null {
    if (this.checkout.branch === target && this.isBusy)
      return { kind: 'operation', folder: '/code/p1', operation: 'rebase' }
    return this.checkout.branch === target && (this.checkout.isDirty || this.halfMoved !== null)
      ? { kind: 'changes', folder: '/code/p1', paths: ['mine.txt'], count: 1 }
      : null
  }

  // What a quit between the files and the branch leaves behind.
  moveFilesOnly(branch: string, commit: string) {
    if (this.checkout.branch === branch && !this.obstacle(branch)) this.halfMoved = commit
  }

  private move(branch: string, from: string, to: string): Ipc.LandMoved {
    const now = this.branches.get(branch) ?? null
    if (now !== null && this.holds(now, to)) return { kind: 'already', commit: now }
    if (now !== from) return { kind: 'elsewhere', commit: now }
    if (!this.holds(to, from)) throw new Error('The work does not hold everything')
    const obstacle = this.obstacle(branch)
    if (obstacle) return { kind: 'blocked', obstacle }
    this.branches.set(branch, to)
    this.moves.push({ branch, from, to })
    return { kind: 'done', commit: to }
  }

  private changed(from: string, files: Files) {
    const before = this.get(from).files
    return [...new Set([...Object.keys(before), ...Object.keys(files)])].filter((path) => before[path] !== files[path])
  }

  // What the remote has under that name.
  remoteTip: (branch: string) => string | undefined = (branch) => this.remote.get(branch)

  // The commands of jobs/*.rs, by the name the page knows them by.
  readonly commands = {
    gitBranches: (): Pick<Ipc.GitBranches, 'current' | 'defaultBranch'> & { branches: Array<{ name: string }> } => ({
      current: 'main',
      defaultBranch: 'main',
      branches: [...this.branches.keys()].map((name) => ({ name }))
    }),
    worktreeCreate: (
      _root: string,
      _project: string,
      branch: string,
      base: string,
      { fromRemote, keepsLocal }: Pick<Ipc.WorktreeOptions, 'fromRemote' | 'keepsLocal'>
    ) => {
      const path = `/wt/${branch}`
      const there = fromRemote ? this.remoteTip(base) : undefined
      const isUsed = there !== undefined && (!keepsLocal || this.holds(there, this.tip(base)))
      this.branches.set(branch, isUsed ? there : this.tip(base))
      this.worktrees.set(path, { branch, files: this.filesOn(branch) })
      return { branch, path, root: path, copied: [] }
    },
    jobStart: (folder: string, base: string | null) => {
      const { branch } = this.worktree(folder)
      if (base === null) return this.tip(branch)
      const there = this.remoteTip(base)
      const starts = [this.tip(base), ...(there === undefined ? [] : [there])].map((commit) =>
        this.mergeBase(commit, this.tip(branch))
      )
      return starts.toSorted((a, b) => Number(this.holds(b, a)) - Number(this.holds(a, b)))[0] ?? ''
    },
    jobHolds: (folder: string, commit: string) => this.holds(this.tip(this.worktree(folder).branch), commit),
    jobCommit: (folder: string, branch: string): Ipc.JobCommitted => {
      const { files } = this.worktree(folder)
      if (treeOf(files) !== treeOf(this.filesOn(branch))) this.branches.set(branch, this.add([this.tip(branch)], files))
      return { kind: 'done', commit: this.tip(branch), tree: treeOf(files) }
    },
    jobChanges: (folder: string, base: string): Ipc.JobChanges => {
      const { files, branch } = this.worktree(folder)
      const commit = treeOf(files) === treeOf(this.filesOn(branch)) ? this.tip(branch) : null
      const paths = this.changed(base, files)
      return {
        tree: treeOf(files),
        commit,
        snapshot: commit,
        skipped: [],
        added: paths.length,
        removed: 0,
        fileCount: paths.length,
        files: paths.map((path) => ({ path, added: 1, removed: 0 })),
        inputs: this.inputs(paths)
      }
    },
    jobIsOnBase: () => false,
    jobFingerprint: (folder: string) => {
      const found = this.worktrees.get(folder)
      return found ? `${this.tip(found.branch)}:${treeOf(found.files)}` : null
    },
    jobRisk: (_root: string, from: string, commit: string) => this.risks(this.changed(from, this.get(commit).files)),
    jobLandLook: (
      _root: string,
      worktree: string | null,
      branch: string,
      target: string,
      start: string | null,
      base: string | null
    ) => {
      const look = this.look(worktree, branch, target, start)
      const others = this.others(look, target, base)
      return { ...look, others, foreign: Math.max(0, look.foreign - (others?.count ?? 0)) }
    },
    jobLandUpdate: (folder: string, branch: string, _target: string, onto: string): Ipc.LandUpdated => {
      const tip = this.tip(branch)
      const { files, conflicts } = this.merged(tip, onto)
      if (conflicts.length > 0) return { kind: 'conflict', files: conflicts }
      if (!this.holds(tip, onto)) this.branches.set(branch, this.add([tip, onto], files))
      this.worktrees.set(folder, { branch, files: this.filesOn(branch) })
      return { kind: 'done', commit: this.tip(branch), tree: treeOf(this.filesOn(branch)) }
    },
    jobLandMove: (_root: string, target: string, from: string, commit: string, tree: string | null) => {
      if (tree !== null && tree !== treeOf(this.get(commit).files)) throw new Error('Other files than the checked ones')
      return this.move(target, from, commit)
    },
    jobLandRecover: (_root: string, target: string, from: string, to: string): Ipc.LandRecovered => {
      const now = this.tip(target)
      const isHere = this.checkout.branch === target && this.halfMoved === to
      if (now === to || (this.holds(to, from) && this.holds(now, to))) return { kind: 'done', commit: now }
      const obstacle = this.obstacle(target)
      if (obstacle && this.isBusy) return { kind: 'blocked', obstacle }
      if (now !== from || !isHere) return { kind: 'nothing', restored: [] }
      this.halfMoved = null
      return { kind: 'nothing', restored: this.changed(from, this.get(to).files) }
    },
    jobLandUndo: (
      _root: string,
      target: string,
      from: string,
      to: string,
      keep: Array<[string, string]>
    ): Ipc.LandUndone => {
      if (this.tip(target) === from) return { kind: 'done' }
      if (this.tip(target) !== to) return { kind: 'elsewhere' }
      const remote = this.remote.get(target)
      const range = [...this.ancestors(to)].filter((id) => !this.holds(from, id))
      if (remote !== undefined && range.some((id) => this.holds(remote, id)))
        return { kind: 'pushed', remote: `origin/${target}` }
      const obstacle = this.obstacle(target)
      if (obstacle) return { kind: 'blocked', obstacle }
      for (const [branch, commit] of keep) if (!this.branches.has(branch)) this.branches.set(branch, commit)
      this.branches.set(target, from)
      return { kind: 'done' }
    },
    jobLandingStart: (_root: string, wanted: string, base: string) => {
      const free = [wanted, ...[2, 3, 4].map((number) => `${wanted}-${number}`)].find(
        (name) => !this.branches.has(name) || this.tip(name) === this.tip(base)
      )
      if (free === undefined) throw new Error('Too many')
      this.branches.set(free, this.tip(base))
      return { branch: free, commit: this.tip(base) }
    },
    jobLandingRefresh: (_root: string, _projectId: string, branch: string, target: string): Ipc.LandUpdated => {
      const { files, conflicts } = this.merged(this.tip(branch), this.tip(target))
      if (conflicts.length > 0) return { kind: 'conflict', files: conflicts }
      this.branches.set(branch, this.add([this.tip(branch), this.tip(target)], files))
      return { kind: 'done', commit: this.tip(branch), tree: treeOf(files) }
    }
  }
}
