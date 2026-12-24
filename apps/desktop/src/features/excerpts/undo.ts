import type { ChangeSet } from '@codemirror/state'
import { MAX_UNDO } from './constants'

// `apply` takes the step back and `revert` makes it again. Both fit the text as it is when their step is on top.
type Step = { apply: ChangeSet; revert: ChangeSet }

// `changed` names the files whose place was changed by someone else since.
type Group = { steps: Map<string, Step>; changed: Set<string> }

export type Taken = { byFile: ReadonlyMap<string, ChangeSet>; changed: ReadonlyArray<string> }

type NewStep = Step & { path: string }

const isTouched = (step: ChangeSet, by: ChangeSet) => {
  let isHit = false
  step.iterChangedRanges((from, to) => {
    if (by.touchesRange(from, to) !== false) isHit = true
  }, true)
  return isHit
}

// The change is carried down through the steps: each is moved past it, and it past each.
const carry = (groups: ReadonlyArray<Group>, path: string, change: ChangeSet) => {
  let moving = change
  for (const { steps, changed } of groups.toReversed()) {
    const step = steps.get(path)
    if (!step) continue
    if (isTouched(step.apply, moving)) {
      moving = step.revert.compose(moving)
      steps.delete(path)
      changed.add(path)
      continue
    }
    const below = moving.map(step.apply, true)
    steps.set(path, { apply: step.apply.map(moving), revert: step.revert.map(below) })
    moving = below
  }
}

const hasSameFiles = (group: Group, steps: ReadonlyArray<NewStep>) =>
  group.changed.size === 0 && group.steps.size === steps.length && steps.every(({ path }) => group.steps.has(path))

export const createUndo = () => {
  let done: Array<Group> = []
  let undone: Array<Group> = []
  let isOpen = false

  const take = (from: Array<Group>, to: Array<Group>, isLocked: (path: string) => boolean): Taken | null => {
    const group = from.pop()
    if (!group) return null
    isOpen = false
    const { steps, changed } = group
    for (const [path, { revert }] of steps) {
      if (!isLocked(path)) continue
      steps.delete(path)
      changed.add(path)
      carry(from, path, revert)
    }
    if (steps.size > 0) {
      const back = [...steps].map(([path, { apply, revert }]) => [path, { apply: revert, revert: apply }] as const)
      to.push({ steps: new Map(back), changed: new Set() })
    }
    return { byFile: new Map([...steps].map(([path, { apply }]) => [path, apply])), changed: [...changed] }
  }

  return {
    record: (steps: ReadonlyArray<NewStep>, isSameEdit: boolean) => {
      undone = []
      const last = done.at(-1)
      if (isSameEdit && isOpen && last && hasSameFiles(last, steps)) {
        for (const { path, apply, revert } of steps) {
          const before = last.steps.get(path)
          if (before)
            last.steps.set(path, { apply: apply.compose(before.apply), revert: before.revert.compose(revert) })
        }
        return
      }
      const group = { steps: new Map(steps.map(({ path, apply, revert }) => [path, { apply, revert }])) }
      done = [...done, { ...group, changed: new Set<string>() }].slice(-MAX_UNDO)
      isOpen = true
    },
    // What is typed after this is a step of its own.
    close: () => {
      isOpen = false
    },
    changedOutside: (path: string, changes: ChangeSet) => {
      carry(done, path, changes)
      carry(undone, path, changes)
      isOpen = false
    },
    undo: (isLocked: (path: string) => boolean) => take(done, undone, isLocked),
    redo: (isLocked: (path: string) => boolean) => take(undone, done, isLocked),
    rename: (from: string, to: string) => {
      for (const { steps, changed } of [...done, ...undone]) {
        const step = steps.get(from)
        if (step) steps.set(to, step)
        steps.delete(from)
        if (changed.delete(from)) changed.add(to)
      }
    }
  }
}

export type Undo = ReturnType<typeof createUndo>
