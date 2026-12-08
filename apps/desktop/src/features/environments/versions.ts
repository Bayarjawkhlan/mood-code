const parts = (version: string) => {
  const [release = '', prerelease] = version.trim().replace(/^v/, '').split('-', 2)
  return { numbers: release.split('.').map((part) => Number.parseInt(part, 10) || 0), prerelease }
}

// Semver order without build metadata: 0.4.0-beta.1 comes before 0.4.0.
export const compareVersions = (a: string, b: string) => {
  const left = parts(a)
  const right = parts(b)
  const length = Math.max(left.numbers.length, right.numbers.length)
  for (let at = 0; at < length; at++) {
    const difference = (left.numbers[at] ?? 0) - (right.numbers[at] ?? 0)
    if (difference !== 0) return Math.sign(difference)
  }
  if (left.prerelease === right.prerelease) return 0
  if (left.prerelease === undefined) return 1
  if (right.prerelease === undefined) return -1
  return left.prerelease.localeCompare(right.prerelease, undefined, { numeric: true })
}
