import { useState } from 'react'
import { addPicks } from './picks'
import type { AddIssues, Picks } from './picks'

export const usePicking = (add: AddIssues, onAllAdded: () => void) => {
  const [picks, setPicks] = useState<Picks>([])
  const [isAdding, setAdding] = useState(false)

  const addAll = async (place: string, shown: ReadonlyArray<string>) => {
    setAdding(true)
    try {
      const left = await addPicks(picks, place, shown, add)
      setPicks(left)
      if (left.length === 0) onAllAdded()
    } finally {
      setAdding(false)
    }
  }

  return { picks, isAdding, setPicks, addAll }
}

export type Picking = ReturnType<typeof usePicking>
