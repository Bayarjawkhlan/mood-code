export const changeBetween = (before: string, after: string) => {
  const shorter = Math.min(before.length, after.length)
  let start = 0
  while (start < shorter && before[start] === after[start]) start++
  let end = 0
  while (end < shorter - start && before[before.length - 1 - end] === after[after.length - 1 - end]) end++
  return { from: start, to: before.length - end, insert: after.slice(start, after.length - end) }
}

// One change per line that differs, so a cursor between two of them keeps its place.
export const changesBetween = (before: string, after: string) => {
  if (before === after) return []
  const from = before.split('\n')
  const to = after.split('\n')
  if (from.length !== to.length) return [changeBetween(before, after)]
  let start = 0
  return from.flatMap((line, index) => {
    const at = start
    start += line.length + 1
    const next = to[index] ?? ''
    if (line === next) return []
    const change = changeBetween(line, next)
    return [{ ...change, from: at + change.from, to: at + change.to }]
  })
}
