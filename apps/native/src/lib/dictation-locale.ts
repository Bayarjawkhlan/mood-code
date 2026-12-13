const normal = (tag: string) => tag.replace('_', '-').toLowerCase()

// A phone set to English with region Mongolia reports en-MN, which no recognizer supports.
export function dictationLocale(phoneTag: string, supported: readonly string[]): string | null {
  const wanted = normal(phoneTag)
  const exact = supported.find((tag) => normal(tag) === wanted)
  if (exact) return exact
  const language = wanted.split('-')[0]
  const sameLanguage = supported.filter((tag) => normal(tag).split('-')[0] === language)
  return sameLanguage.find((tag) => normal(tag) === `${language}-us`) ?? sameLanguage[0] ?? null
}
