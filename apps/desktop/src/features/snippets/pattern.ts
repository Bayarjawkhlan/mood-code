// JavaScript's own engine cannot be stopped, and a pattern in somebody else's snippet can keep it busy for years. This
// one counts its steps.
export type Steps = { steps: number }

type Slots = ReadonlyArray<number>

type Instruction =
  | { op: 'char'; test: (char: string) => boolean; isBack: boolean }
  | { op: 'split'; first: number; second: number }
  | { op: 'jump'; to: number }
  | { op: 'save'; slot: number }
  | { op: 'clear'; from: number; to: number }
  | { op: 'moved'; slot: number }
  | { op: 'edge'; at: string }
  | { op: 'again'; group: number; isBack: boolean }
  | { op: 'look'; end: number; isNegative: boolean }
  | { op: 'match' }

type Emit = (isBack: boolean) => void

type Program = { code: ReadonlyArray<Instruction>; slots: number; groups: number; flags: string }

const MAX_PATTERN = 2000
const MAX_CODE = 5000
const MAX_SLOTS = 400
const MAX_NESTED = 50

const TOKEN =
  /\\(?:x[\dA-Fa-f]{2}|u[\dA-Fa-f]{4}|c[A-Za-z]|[0-3][0-7]{0,2}|[4-7][0-7]?|[^])|\[(?:\\[^]|[^\]\\])*\]|[^]/y
const UNICODE_TOKEN =
  /\\(?:x[\dA-Fa-f]{2}|u[Dd][89ABab][\dA-Fa-f]{2}\\u[Dd][C-Fc-f][\dA-Fa-f]{2}|u[\dA-Fa-f]{4}|u\{[^}]*\}|[pP]\{[^}]*\}|c[A-Za-z]|[^])|\[(?:\\[^]|[^\]\\])*\]|[^]/uy
const COUNT = /\{(\d+)(?:(,)(\d*))?\}/y
const NAME = /\?<([^>=!][^>]*)>/y

const LINE_BREAK = /[\n\r\u2028\u2029]/
const WORD = /\w/

const testOf = (token: string, flags: string) => {
  const regex = new RegExp(`^(?:${token})$`, flags.replace(/[^isu]/g, ''))
  const known = new Map<string, boolean>()
  return (char: string) => {
    const answer = known.get(char) ?? regex.test(char)
    known.set(char, answer)
    return answer
  }
}

// Null for a pattern that is wrong, too long or uses what is not known here.
const compile = (source: string, flags: string): Program | null => {
  if (source.length > MAX_PATTERN) return null
  const isUnicode = flags.includes('u')
  const bare = source.replace(/\\[^]|\[(?:\\[^]|[^\]\\])*\]/g, '_')
  const groups = (bare.match(/\((?!\?)|\(\?<(?![=!])/g)?.length ?? 0) + 1
  const names = new Map<string, number>()
  const code: Array<Instruction> = []
  let slots = groups * 2
  let opened = 1
  let nested = 0
  let at = 0
  let isKnown = true

  const add = (instruction: Instruction) => {
    if (code.length >= MAX_CODE) isKnown = false
    else code.push(instruction)
  }
  const match = (pattern: RegExp) => {
    pattern.lastIndex = at
    const found = pattern.exec(source)
    if (found) at += found[0].length
    return found
  }
  const take = (text: string) => {
    if (!source.startsWith(text, at)) return false
    at += text.length
    return true
  }

  const readChoice = (): Emit => {
    const options = [readSequence()]
    while (take('|')) options.push(readSequence())
    return (isBack) => {
      const jumps: Array<Instruction & { op: 'jump' }> = []
      options.forEach((option, index) => {
        if (index === options.length - 1) return option(isBack)
        const split = { op: 'split' as const, first: code.length + 1, second: 0 }
        add(split)
        option(isBack)
        const jump = { op: 'jump' as const, to: 0 }
        jumps.push(jump)
        add(jump)
        split.second = code.length
      })
      for (const jump of jumps) jump.to = code.length
    }
  }

  const readSequence = (): Emit => {
    const items: Array<Emit> = []
    while (isKnown && at < source.length && source[at] !== '|' && source[at] !== ')') items.push(readRepeated())
    return (isBack) => {
      for (const item of isBack ? items.toReversed() : items) item(isBack)
    }
  }

  const readRepeated = (): Emit => {
    const firstGroup = opened
    const item = readItem()
    const count = match(COUNT)
    const least = count ? Number(count[1]) : take('+') ? 1 : 0
    const isOpenEnded = count ? count[2] !== undefined && count[3] === '' : source[at - 1] === '+' && least === 1
    let most = Infinity
    if (count) most = isOpenEnded ? Infinity : Number(count[3] ?? count[1])
    else if (!isOpenEnded && !take('*')) {
      if (!take('?')) return item
      most = 1
    }
    const isLazy = take('?')
    const lastGroup = opened
    const once = (isBack: boolean) => {
      if (lastGroup > firstGroup) add({ op: 'clear', from: firstGroup * 2, to: lastGroup * 2 })
      item(isBack)
    }
    return (isBack) => {
      for (let done = 0; done < least && isKnown; done++) once(isBack)
      const splits: Array<Instruction & { op: 'split' }> = []
      const optional = (after: (start: number) => void) => {
        const start = code.length
        const split = { op: 'split' as const, first: start + 1, second: start + 1 }
        splits.push(split)
        add(split)
        const slot = slots++
        add({ op: 'save', slot })
        once(isBack)
        add({ op: 'moved', slot })
        after(start)
      }
      if (most === Infinity) optional((to) => add({ op: 'jump', to }))
      else for (let done = least; done < most && isKnown; done++) optional(() => {})
      for (const split of splits) split[isLazy ? 'first' : 'second'] = code.length
    }
  }

  const readGroup = (): Emit => {
    const isBehind = source.startsWith('?<=', at) || source.startsWith('?<!', at)
    const isAhead = source.startsWith('?=', at) || source.startsWith('?!', at)
    const isNegative = source[at + (isBehind ? 2 : 1)] === '!'
    const isLook = isBehind || isAhead
    let group: number | null = null
    if (isLook) at += isBehind ? 3 : 2
    else if (!take('?:')) {
      group = opened++
      const name = match(NAME)?.[1]
      if (name !== undefined) {
        if (names.has(name)) isKnown = false
        names.set(name, group)
      } else if (source[at] === '?') isKnown = false
    }
    if (++nested > MAX_NESTED) isKnown = false
    const inner = isKnown ? readChoice() : () => {}
    nested--
    at++
    if (isLook)
      return () => {
        const look = { op: 'look' as const, end: 0, isNegative }
        add(look)
        inner(isBehind)
        add({ op: 'match' })
        look.end = code.length
      }
    return (isBack) => {
      if (group === null) return inner(isBack)
      add({ op: 'save', slot: group * 2 + (isBack ? 1 : 0) })
      inner(isBack)
      add({ op: 'save', slot: group * 2 + (isBack ? 0 : 1) })
    }
  }

  const readItem = (): Emit => {
    if (take('(')) return readGroup()
    for (const edge of ['^', '$', '\\b', '\\B']) if (take(edge)) return () => add({ op: 'edge', at: edge })
    const digits = /^\\([1-9]\d*)/.exec(source.slice(at))?.[1]
    if (digits !== undefined && Number(digits) < groups) {
      at += digits.length + 1
      return (isBack) => add({ op: 'again', group: Number(digits), isBack })
    }
    if (source.startsWith('\\k<', at) && (isUnicode || bare.includes('(?<'))) {
      const end = source.indexOf('>', at)
      const name = source.slice(at + 3, end)
      at = end + 1
      return (isBack) => {
        const group = names.get(name)
        if (group === undefined) isKnown = false
        else add({ op: 'again', group, isBack })
      }
    }
    if (/^\\c(?![A-Za-z])/.test(source.slice(at, at + 3))) isKnown = false
    const token = match(isUnicode ? UNICODE_TOKEN : TOKEN)?.[0] ?? ''
    if (token === '') isKnown = false
    const test = isKnown ? testOf(token, flags) : () => false
    return (isBack) => add({ op: 'char', test, isBack })
  }

  try {
    // Says what is wrong in it; it is never run.
    void new RegExp(source, flags)
    const emit = readChoice()
    if (isKnown && at === source.length) emit(false)
    else isKnown = false
    add({ op: 'match' })
  } catch {
    return null
  }
  return isKnown && slots <= MAX_SLOTS ? { code, slots, groups, flags } : null
}

const LOW = /[\uDC00-\uDFFF]/
const HIGH = /[\uD800-\uDBFF]/

const charAt = (text: string, at: number, isBack: boolean, isUnicode: boolean) => {
  const one = text[isBack ? at - 1 : at] ?? ''
  if (!isUnicode || !one) return one
  const [high = '', low = ''] = isBack ? [text[at - 2], one] : [one, text[at + 1]]
  return HIGH.test(high) && LOW.test(low) ? high + low : one
}

const run = (
  program: Program,
  text: string,
  from: number,
  start: number,
  before: Slots,
  budget: Steps
): Slots | null => {
  const { code, flags } = program
  const isUnicode = flags.includes('u')
  const isWord = (at: number) => WORD.test(text[at] ?? '')
  const isAtEdge = (edge: string, at: number) => {
    if (edge === '^') return at === 0 || (flags.includes('m') && LINE_BREAK.test(text[at - 1] ?? ''))
    if (edge === '$') return at === text.length || (flags.includes('m') && LINE_BREAK.test(text[at] ?? ''))
    return (isWord(at - 1) !== isWord(at)) === (edge === '\\b')
  }
  const later: Array<{ pc: number; at: number; slots: Slots }> = [{ pc: from, at: start, slots: before }]
  for (let thread = later.pop(); thread; thread = later.pop()) {
    let { pc, at, slots } = thread
    for (let isAlive = true; isAlive;) {
      if (--budget.steps < 0) return null
      const step = code[pc++]
      switch (step?.op) {
        case 'char': {
          const char = charAt(text, at, step.isBack, isUnicode)
          isAlive = char !== '' && step.test(char)
          at += step.isBack ? -char.length : char.length
          break
        }
        case 'split':
          later.push({ pc: step.second, at, slots })
          pc = step.first
          break
        case 'jump':
          pc = step.to
          break
        case 'save':
          slots = slots.with(step.slot, at)
          break
        case 'clear':
          slots = slots.map((value, slot) => (slot >= step.from && slot < step.to ? -1 : value))
          break
        case 'moved':
          isAlive = slots[step.slot] !== at
          break
        case 'edge':
          isAlive = isAtEdge(step.at, at)
          break
        case 'again': {
          const [begin = -1, end = -1] = slots.slice(step.group * 2, step.group * 2 + 2)
          if (begin < 0 || end < 0) break
          const length = end - begin
          budget.steps -= length
          const [first, last] = step.isBack ? [at - length, at] : [at, at + length]
          const same = flags.includes('i') ? (value: string) => value.toLowerCase() : (value: string) => value
          isAlive = first >= 0 && same(text.slice(first, last)) === same(text.slice(begin, end))
          at = step.isBack ? first : last
          break
        }
        case 'look': {
          const found = run(program, text, pc, at, slots, budget)
          isAlive = (found === null) === step.isNegative
          if (found && !step.isNegative) slots = found
          pc = step.end
          break
        }
        case 'match':
        case undefined:
          return slots.with(1, at)
      }
    }
  }
  return null
}

type Found = { from: number; to: number; groups: Array<string | undefined> }

// Null when it gave up: the pattern is no pattern, or `budget` ran out.
export const matchesOf = (text: string, source: string, flags: string, budget: Steps): Array<Found> | null => {
  const program = compile(source, flags)
  if (!program) return null
  const found: Array<Found> = []
  const empty: Slots = Array.from({ length: program.slots }, () => -1)
  for (let at = 0; at <= text.length;) {
    const slots = run(program, text, 0, at, empty.with(0, at), budget)
    if (budget.steps < 0) return null
    const to = slots?.[1] ?? -1
    if (slots) {
      const groups = Array.from({ length: program.groups }, (_, group) => {
        const [begin = -1, end = -1] = slots.slice(group * 2, group * 2 + 2)
        return begin < 0 || end < 0 ? undefined : text.slice(begin, end)
      })
      found.push({ from: at, to, groups })
      if (!flags.includes('g')) break
    }
    at = to > at ? to : at + (charAt(text, at, false, flags.includes('u')).length || 1)
  }
  return found
}
