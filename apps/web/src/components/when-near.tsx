import { useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'

// About two screens ahead, so a fast scroll still finds the picture decoded.
const AHEAD = '1200px 0px'

export const WhenNear = ({
  children,
  placeholder,
  className
}: {
  children: ReactNode
  placeholder: ReactNode
  className?: string
}) => {
  const ref = useRef<HTMLDivElement>(null)
  const [near, setNear] = useState(false)

  useEffect(() => {
    const node = ref.current
    if (!node || near) return
    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) return
        setNear(true)
        observer.disconnect()
      },
      { rootMargin: AHEAD }
    )
    observer.observe(node)
    return () => observer.disconnect()
  }, [near])

  return (
    <div ref={ref} className={className}>
      {near ? children : placeholder}
    </div>
  )
}
