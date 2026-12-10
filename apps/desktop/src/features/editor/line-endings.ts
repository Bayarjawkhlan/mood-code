export type LineEnding = '\n' | '\r\n'

export const lineEndingOf = (text: string): LineEnding => {
  const windows = text.split('\r\n').length - 1
  const unix = text.split('\n').length - 1 - windows
  return windows > unix ? '\r\n' : '\n'
}
