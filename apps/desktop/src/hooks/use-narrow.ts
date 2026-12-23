import { useCallback, useState } from 'react'

// Whether the element the ref is on is narrower than `limit` pixels.
export const useNarrow = (limit: number) => {
  const [isNarrow, setIsNarrow] = useState(false)

  const ref = useCallback(
    (node: HTMLElement | null) => {
      if (!node) return undefined
      const measure = () => setIsNarrow(node.clientWidth > 0 && node.clientWidth < limit)
      const observer = new ResizeObserver(measure)
      observer.observe(node)
      measure()
      return () => observer.disconnect()
    },
    [limit]
  )

  return [ref, isNarrow] as const
}
