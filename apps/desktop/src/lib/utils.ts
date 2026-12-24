export { cn } from 'cn'

export const isMacOS = () => navigator.userAgent.includes('Mac')

// A cut between the halves of a surrogate pair leaves a lone surrogate, which the Rust side refuses as JSON.
export const sliceWhole = (text: string, end: number) => {
  const last = text.charCodeAt(end - 1)
  return text.slice(0, end < text.length && last >= 0xd800 && last <= 0xdbff ? end - 1 : end)
}

// Quotes text somebody else wrote; the fence outgrows any backtick run inside, so the text cannot close it.
export const fenced = (text: string) => {
  const longestRun = Math.max(0, ...(text.match(/`+/g) ?? []).map((run) => run.length))
  const fence = '`'.repeat(Math.max(3, longestRun + 1))
  return `${fence}markdown\n${text}\n${fence}`
}
