// Letters in order, best where they follow each other or start a word. -1 when the text does not hold them.
export const fuzzyScore = (query: string, text: string) => {
  const lower = text.toLowerCase()
  let score = 0
  let position = -1
  for (const letter of query.toLowerCase()) {
    if (letter === ' ') continue
    const next = lower.indexOf(letter, position + 1)
    if (next === -1) return -1
    score += next === position + 1 ? 3 : 1
    position = next
  }
  return score
}
