import { ChangeSet, Text } from '@codemirror/state'
import { describe, expect, it } from 'vitest'
import { cutExcerpts, edited, filePlace, received, receivedAll, viewPos, widened } from './excerpts'
import type { Reshaped } from './excerpts'
import type { Excerpts, FileLines } from './types'
import { createUndo } from './undo'

const text = (value: string) => Text.of(value.split('\n'))

const numbered = (name: string, count: number) =>
  text(Array.from({ length: count }, (_, index) => `${name}${index + 1}`).join('\n'))

const free = () => false

const line = (number: number) => ({ first: number, last: number })

const cut = (docs: Record<string, Text>, files: ReadonlyArray<FileLines>, limit = 300) =>
  cutExcerpts(new Map(Object.entries(docs)), files, limit)

const linesShown = ({ docs, list }: Excerpts) =>
  list.map(({ path, from, to }) => {
    const doc = docs.get(path)
    return `${path} ${doc?.lineAt(from).number}-${doc?.lineAt(to).number}`
  })

describe('cutting', () => {
  it('shows three lines around each place and joins those that touch', () => {
    const {
      list,
      docs,
      text: shown
    } = cut({ a: numbered('a', 60), b: numbered('b', 3) }, [
      { path: 'a', lines: [line(40), line(5), line(12), line(20)] },
      { path: 'b', lines: [line(2)] }
    ])
    expect(linesShown({ list, docs })).toEqual(['a 2-15', 'a 17-23', 'a 37-43', 'b 1-3'])
    expect(shown.line(15).text).toBe('a17')
    expect(shown.lines).toBe(14 + 7 + 7 + 3)
  })

  it('stops at the limit and counts the places left out', () => {
    const files = [
      { path: 'a', lines: [line(5), line(6), line(30), line(50)] },
      { path: 'b', lines: [line(5), line(6)] }
    ]
    const { list, docs, hidden } = cut({ a: numbered('a', 60), b: numbered('b', 9) }, files, 2)
    expect(list).toHaveLength(2)
    expect(hidden).toBe(3)
    expect([...docs.keys()]).toEqual(['a'])
  })

  it('clamps places a file no longer has', () => {
    expect(linesShown(cut({ a: numbered('a', 4) }, [{ path: 'a', lines: [line(90)] }]))).toEqual(['a 4-4'])
  })
})

describe('more lines', () => {
  it('joins excerpts that come to touch', () => {
    const start = cut({ a: numbered('a', 60) }, [{ path: 'a', lines: [line(10), line(25)] }])
    expect(linesShown(start)).toEqual(['a 7-13', 'a 22-28'])
    const more = widened(start, 0, 0, 10)
    expect(more && linesShown(more.excerpts)).toEqual(['a 7-28'])
    expect(more?.changes.apply(start.text).lines).toBe(22)
  })
})

describe('changes from outside', () => {
  const start = () => cut({ a: numbered('a', 60) }, [{ path: 'a', lines: [line(10), line(25)] }])
  const change = (spec: { from: number; to?: number; insert?: string }) => {
    const before = start()
    const doc = before.docs.get('a') ?? Text.empty
    const changes = ChangeSet.of(spec, doc.length)
    return { ...received(before, 'a', changes, changes.apply(doc)), before }
  }

  it('keeps whole lines when a line break at the edge goes', () => {
    const doc = numbered('a', 60)
    const { excerpts, changes, before } = change({ from: doc.line(6).to, to: doc.line(7).from })
    expect(linesShown(excerpts)).toEqual(['a 6-12', 'a 21-27'])
    expect(changes.apply(before.text).line(1).text).toBe('a6a7')
  })

  it('joins excerpts when what lay between is gone', () => {
    const doc = numbered('a', 60)
    const { excerpts, changes, before } = change({ from: doc.line(12).from, to: doc.line(24).from })
    expect(linesShown(excerpts)).toEqual(['a 7-16'])
    expect(changes.apply(before.text).toJSON()).toEqual([
      'a7',
      'a8',
      'a9',
      'a10',
      'a11',
      'a24',
      'a25',
      'a26',
      'a27',
      'a28'
    ])
  })

  it('leaves the view alone when the change is elsewhere in the file', () => {
    const { excerpts, changes } = change({ from: 0, insert: 'new\n' })
    expect(changes.empty).toBe(true)
    expect(linesShown(excerpts)).toEqual(['a 8-14', 'a 23-29'])
  })
})

describe('places', () => {
  it('goes from the view to the file and back', () => {
    const start = cut({ a: numbered('a', 60), b: numbered('b', 60) }, [
      { path: 'a', lines: [line(10)] },
      { path: 'b', lines: [line(20)] }
    ])
    const pos = start.text.line(8 + 2).from + 1
    expect(filePlace(start, pos)).toEqual({ path: 'b', line: 19, column: 1 })
    const inFile = (start.docs.get('b')?.line(19).from ?? 0) + 1
    expect(viewPos(start, 'b', inFile)).toBe(pos)
    expect(viewPos(start, 'b', 0)).toBeNull()
  })
})

const randomFrom = (seed: number) => {
  let state = seed
  return (below: number) => {
    state = (state * 1_103_515_245 + 12_345) % 2_147_483_648
    return Math.floor((state / 2_147_483_648) * below)
  }
}

const WORDS = ['', 'x', 'word', '\n', 'two\nlines', '\n\n', 'end\n', '\nstart', 'ü🙂']

describe.each([1, 7, 42, 2026, 90_210, 31_337])('random edits, seed %i', (seed) => {
  it('keeps every excerpt equal to its range', () => {
    const random = randomFrom(seed)
    const word = () => WORDS[random(WORDS.length)] ?? ''
    const names = ['a', 'b', 'c', 'd']
    const files = new Map(names.map((name) => [name, numbered(name, 40 + random(80))]))
    const places = names.map((path) => ({
      path,
      lines: Array.from({ length: 4 }, () => line(1 + random(files.get(path)?.lines ?? 1)))
    }))
    const start = cutExcerpts(files, places, 300)
    let shown = start.text
    let excerpts: Excerpts = start
    const undo = createUndo()

    const apply = ({ changes, excerpts: next }: Reshaped) => {
      shown = changes.apply(shown)
      excerpts = next
    }

    const check = (step: string) => {
      const parts = excerpts.list.map(({ path, from, to }) => files.get(path)?.sliceString(from, to))
      expect(shown.toString(), step).toBe(parts.join('\n'))
      excerpts.list.forEach((excerpt, index) => {
        const { path, from, to, at, end } = excerpt
        const doc = files.get(path)
        expect(excerpts.docs.get(path)?.eq(doc ?? Text.empty), step).toBe(true)
        expect([doc?.lineAt(from).from, doc?.lineAt(to).to], step).toEqual([from, to])
        expect([at, end - at], step).toEqual([index === 0 ? 0 : (excerpts.list[index - 1]?.end ?? 0) + 1, to - from])
        const next = excerpts.list[index + 1]
        if (next?.path === path) expect(next.from, step).toBeGreaterThan(to + 1)
      })
    }

    const typeHere = (cursors: number) => {
      const spots = Array.from({ length: cursors }, () => {
        const excerpt = excerpts.list[random(excerpts.list.length)]
        const [at, end] = [excerpt?.at ?? 0, excerpt?.end ?? 0]
        const from = at + random(end - at + 1)
        return { from, to: Math.min(from + (random(3) === 0 ? random(30) : 0), end) }
      }).toSorted((a, b) => a.from - b.from)
      const apart = spots.filter(
        (spot, index) => index === 0 || spot.from > Math.max(...spots.slice(0, index).map(({ to }) => to))
      )
      const changes = ChangeSet.of(
        apart.map((spot) => ({ ...spot, insert: word() })),
        shown.length
      )
      const { byFile, excerpts: next } = edited(excerpts, changes)
      const steps = [...byFile].map(([path, revert]) => ({
        path,
        revert,
        apply: revert.invert(files.get(path) ?? Text.empty)
      }))
      for (const [path, own] of byFile) files.set(path, own.apply(files.get(path) ?? Text.empty))
      apply({ changes, excerpts: next })
      if (steps.length > 0) undo.record(steps, random(2) === 0)
    }

    const typeElsewhere = () => {
      const path = names[random(names.length)] ?? 'a'
      const doc = files.get(path) ?? Text.empty
      const specs = Array.from({ length: 1 + random(3) }, () => random(doc.length + 1))
        .toSorted((a, b) => a - b)
        .filter((from, index, all) => index === 0 || from > (all[index - 1] ?? 0) + 40)
        .map((from) => ({ from, to: Math.min(from + (random(2) === 0 ? random(40) : 0), doc.length), insert: word() }))
      const changes = ChangeSet.of(specs, doc.length)
      const after = changes.apply(doc)
      files.set(path, after)
      apply(received(excerpts, path, changes, after))
      undo.changedOutside(path, changes)
    }

    const takeBack = (isRedo: boolean) => {
      const taken = isRedo ? undo.redo(free) : undo.undo(free)
      if (!taken) return
      for (const [path, own] of taken.byFile) files.set(path, own.apply(files.get(path) ?? Text.empty))
      apply(receivedAll(excerpts, taken.byFile))
    }

    const widen = () => {
      const next = widened(excerpts, random(excerpts.list.length), random(3), random(3))
      if (next) apply(next)
    }

    for (let step = 0; step < 1500; step++) {
      const kind = random(12)
      if (kind < 3) typeHere(1)
      else if (kind < 6) typeHere(2 + random(6))
      else if (kind < 8) typeElsewhere()
      else if (kind < 10) takeBack(false)
      else if (kind < 11) takeBack(true)
      else if (random(4) === 0) widen()
      check(`step ${step} kind ${kind}`)
    }
  })

  it('undoes everything typed here when nobody else wrote', () => {
    const random = randomFrom(seed)
    const files = new Map([
      ['a', numbered('a', 50)],
      ['b', numbered('b', 50)]
    ])
    const before = [...files.values()].map(String)
    let excerpts: Excerpts = cutExcerpts(
      files,
      [...files.keys()].map((path) => ({ path, lines: [line(10), line(40)] })),
      300
    )
    const undo = createUndo()
    for (let step = 0; step < 200; step++) {
      const spots = excerpts.list.filter(() => random(2) === 0).map(({ at, end }) => ({ at, end }))
      const changes = ChangeSet.of(
        spots.map(({ at, end }) => ({ from: at + random(end - at + 1), to: end, insert: WORDS[random(WORDS.length)] })),
        excerpts.list.at(-1)?.end ?? 0
      )
      const { byFile, excerpts: next } = edited(excerpts, changes)
      const steps = [...byFile].map(([path, revert]) => ({
        path,
        revert,
        apply: revert.invert(excerpts.docs.get(path) ?? Text.empty)
      }))
      excerpts = next
      if (steps.length > 0) undo.record(steps, random(3) === 0)
    }
    const after = [...excerpts.docs.values()].map(String)
    for (let taken = undo.undo(free); taken; taken = undo.undo(free))
      excerpts = receivedAll(excerpts, taken.byFile).excerpts
    expect([...excerpts.docs.values()].map(String)).toEqual(before)
    for (let taken = undo.redo(free); taken; taken = undo.redo(free))
      excerpts = receivedAll(excerpts, taken.byFile).excerpts
    expect([...excerpts.docs.values()].map(String)).toEqual(after)
  })
})

describe('undo after somebody else wrote', () => {
  const doc = () => text('one\ntwo\nthree')
  const step = (path: string, before: Text, spec: { from: number; to?: number; insert?: string }) => {
    const revert = ChangeSet.of(spec, before.length)
    return { path, revert, apply: revert.invert(before), after: revert.apply(before) }
  }

  it('moves with a change elsewhere', () => {
    const undo = createUndo()
    const own = step('a', doc(), { from: 4, to: 7, insert: 'TWO' })
    undo.record([own], false)
    const outside = ChangeSet.of({ from: 0, insert: 'zero\n' }, own.after.length)
    undo.changedOutside('a', outside)
    const taken = undo.undo(free)
    expect(taken?.byFile.get('a')?.apply(outside.apply(own.after)).toString()).toBe('zero\none\ntwo\nthree')
    expect(taken?.changed).toEqual([])
  })

  it('leaves the changed file alone, names it, and still undoes the others', () => {
    const undo = createUndo()
    const own = step('a', doc(), { from: 4, to: 7, insert: 'TWO' })
    const other = step('b', doc(), { from: 0, to: 3, insert: 'ONE' })
    undo.record([own, other], false)
    undo.changedOutside('a', ChangeSet.of({ from: 5, to: 6, insert: 'o' }, own.after.length))
    const taken = undo.undo(free)
    expect(taken?.changed).toEqual(['a'])
    expect([...(taken?.byFile.keys() ?? [])]).toEqual(['b'])
    expect(taken?.byFile.get('b')?.apply(other.after).toString()).toBe('one\ntwo\nthree')
    expect(undo.redo(free)?.byFile.size).toBe(1)
  })
})
