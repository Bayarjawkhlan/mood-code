import { ArrowUpIcon, SquareIcon } from 'lucide-react'
import { useState } from 'react'

import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { ACCESS_OPTIONS } from '@/features/settings/constants'
import { useSettings } from '@/features/settings/store'
import type { Session } from '@/features/workspace/types'

import { sendPrompt, stopRun } from '../utils'

type ComposerProps = { session: Session; isRunning: boolean }

export const Composer = ({ session, isRunning }: ComposerProps) => {
  const access = useSettings((state) => state.access)
  const update = useSettings((state) => state.update)

  const [draft, setDraft] = useState('')

  const handleSend = () => {
    const prompt = draft.trim()
    if (!prompt || isRunning) return
    setDraft('')
    void sendPrompt(session.id, prompt)
  }

  const handleKeyDown = (event: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault()
      handleSend()
    }
  }

  return (
    <div className="rounded-xl border bg-card p-2 shadow-sm">
      <Textarea
        value={draft}
        onChange={(event) => setDraft(event.target.value)}
        onKeyDown={handleKeyDown}
        placeholder={`Ask ${session.agent === 'claude' ? 'Claude' : 'Codex'} to do something…`}
        className="max-h-60 min-h-16 resize-none border-0 bg-transparent p-1 shadow-none focus-visible:ring-0 dark:bg-transparent"
      />
      <div className="flex items-center gap-2 pt-1">
        <span className="rounded bg-secondary px-1.5 py-0.5 text-[11px] font-medium capitalize">{session.agent}</span>
        <select
          value={access}
          onChange={(event) => update({ access: event.target.value as typeof access })}
          className="h-6 rounded border bg-transparent px-1 text-[11px] text-muted-foreground"
          title="What the agent may do"
        >
          {ACCESS_OPTIONS.map((option) => (
            <option key={option.id} value={option.id}>
              {option.label}
            </option>
          ))}
        </select>
        <div className="ml-auto">
          {isRunning ? (
            <Button size="icon-sm" variant="secondary" aria-label="Stop" onClick={() => stopRun(session.id)}>
              <SquareIcon />
            </Button>
          ) : (
            <Button size="icon-sm" aria-label="Send" disabled={!draft.trim()} onClick={handleSend}>
              <ArrowUpIcon />
            </Button>
          )}
        </div>
      </div>
    </div>
  )
}
