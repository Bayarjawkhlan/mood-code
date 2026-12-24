// A change to the text while an input method composes a word breaks that word, so changes wait here until it is done.
export const createComposingQueue = () => {
  const waiting: Array<() => void> = []
  const flush = (isComposing: boolean) => {
    while (waiting.length > 0 && !isComposing) waiting.shift()?.()
  }
  return {
    flush,
    run: (isComposing: boolean, change: () => void) => {
      waiting.push(change)
      flush(isComposing)
    },
    clear: () => {
      waiting.length = 0
    }
  }
}
