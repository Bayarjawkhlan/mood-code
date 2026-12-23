import { useEffect, useState } from 'react'
import { ipc } from '@/lib/ipc'

const READ_MS = 60_000

export const useOnBattery = (isAsked: boolean) => {
  const [isOnBattery, setOnBattery] = useState(false)

  useEffect(() => {
    if (!isAsked) return
    let isCurrent = true
    const read = () => {
      ipc
        .powerOnBattery()
        .then((next) => {
          if (isCurrent) setOnBattery(next)
        })
        .catch((error: unknown) => console.error('Could not read the power source', error))
    }
    read()
    const timer = setInterval(read, READ_MS)
    return () => {
      isCurrent = false
      clearInterval(timer)
    }
  }, [isAsked])

  return isAsked && isOnBattery
}
