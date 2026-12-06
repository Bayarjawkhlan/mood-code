import { useState } from 'react'

import { Input } from '@/components/ui/input'
import { cn } from '@/lib/utils'

type CommitInputProps = {
  id: string
  value: string
  placeholder?: string
  describedBy?: string
  className?: string
  onCommit: (value: string) => Promise<void>
}

export const CommitInput = ({ id, value, placeholder, describedBy, className, onCommit }: CommitInputProps) => {
  const [draft, setDraft] = useState(value)
  const [saved, setSaved] = useState(value)

  if (saved !== value) {
    setSaved(value)
    setDraft(value)
  }

  const handleCommit = async () => {
    if (draft === value) return
    try {
      await onCommit(draft)
    } catch {
      setDraft(value)
    }
  }

  const handleKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter') event.currentTarget.blur()
    if (event.key === 'Escape' && draft !== value) {
      event.preventDefault()
      event.stopPropagation()
      setDraft(value)
    }
  }

  return (
    <Input
      id={id}
      value={draft}
      placeholder={placeholder}
      aria-describedby={describedBy}
      spellCheck={false}
      autoComplete="off"
      onChange={(event) => setDraft(event.target.value)}
      onBlur={() => void handleCommit()}
      onKeyDown={handleKeyDown}
      className={cn('h-8 md:text-[13px]', className)}
    />
  )
}
