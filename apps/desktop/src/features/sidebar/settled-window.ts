type Rows = { shown: number; spare: number }

// `spare` rows on both sides keep the keyboard's next card and a fast scroll in the list.
export const windowOf = (first: number, count: number, { shown, spare }: Rows) => {
  const from = Math.max(0, Math.min(first, count - shown) - spare)
  return { from, to: Math.min(count, from + shown + 2 * spare + 1) }
}
