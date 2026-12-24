import { useEffect, useRef, useState } from 'react'

const OVERSCAN = 12

export const useVirtualRows = (rowHeight: number) => {
  const scrollRef = useRef<HTMLDivElement>(null)
  const [visible, setVisible] = useState({ first: 0, count: 60 })

  useEffect(() => {
    const scroller = scrollRef.current
    if (!scroller) return
    const measure = () => {
      const first = Math.max(Math.floor(scroller.scrollTop / rowHeight) - OVERSCAN, 0)
      const count = Math.ceil(scroller.clientHeight / rowHeight) + 2 * OVERSCAN
      setVisible((now) => (now.first === first && now.count === count ? now : { first, count }))
    }
    const observer = new ResizeObserver(measure)
    observer.observe(scroller)
    scroller.addEventListener('scroll', measure, { passive: true })
    return () => {
      observer.disconnect()
      scroller.removeEventListener('scroll', measure)
    }
  }, [rowHeight])

  const isInView = (index: number) => {
    const scroller = scrollRef.current
    const top = index * rowHeight
    return (
      scroller !== null && top >= scroller.scrollTop && top + rowHeight <= scroller.scrollTop + scroller.clientHeight
    )
  }

  const scrollTo = (index: number) => {
    const scroller = scrollRef.current
    if (!scroller) return
    const top = index * rowHeight
    if (top < scroller.scrollTop) scroller.scrollTop = top
    else if (top + rowHeight > scroller.scrollTop + scroller.clientHeight) {
      scroller.scrollTop = top + rowHeight - scroller.clientHeight
    }
  }

  const page = () => Math.max(Math.floor((scrollRef.current?.clientHeight ?? 0) / rowHeight) - 1, 1)

  return { scrollRef, visible, isInView, scrollTo, page }
}
