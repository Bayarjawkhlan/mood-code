export const splitFrontMatter = (text: string) => {
  const match = /^\uFEFF?---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(text)
  if (!match) return { frontMatter: null, body: text }
  return { frontMatter: match[1] ?? '', body: text.slice(match[0].length) }
}

export const shortPath = (path: string, home: string) =>
  home !== '' && (path === home || path.startsWith(`${home}/`)) ? `~${path.slice(home.length)}` : path
