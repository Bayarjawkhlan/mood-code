import { useEffect, useState } from 'react'

export const useNow = (tickMs?: number) => {
  const [now, setNow] = useState(() => Date.now())

  useEffect(() => {
    if (tickMs === undefined) return
    const timer = setInterval(() => setNow(Date.now()), tickMs)
    return () => clearInterval(timer)
  }, [tickMs])

  return now
}
