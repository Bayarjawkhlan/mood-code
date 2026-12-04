import { ArrowUpIcon, SquareIcon } from 'lucide-react'
import { useState } from 'react'

import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { ACCESS_OPTIONS } from '@/features/settings/constants'
import { useSettings } from '@/features/settings/store'
import type { AgentKind } from '@/lib/ipc'
import { cn } from '@/lib/utils'

import { AgentLogo } from './agent-logo'

const AGENT_LABEL: Record<AgentKind, string> = { claude: 'Claude', codex: 'Codex' }

type ComposerProps = {
  agent: AgentKind
  isRunning: boolean
  autoFocus?: boolean
  onAgentChange?: (agent: AgentKind) => void
  onSend: (prompt: string) => void
  onStop?: () => void
}

export const Composer = ({ agent, isRunning, autoFocus, onAgentChange, onSend, onStop }: ComposerProps) => {
  const access = useSettings((state) => state.access)
  const update = useSettings((state) => state.update)

  const [draft, setDraft] = useState('')

  const handleSend = () => {
    const prompt = draft.trim()
    if (!prompt || isRunning) return
    setDraft('')
    onSend(prompt)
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
        autoFocus={autoFocus}
        data-composer-input
        placeholder={`Ask ${AGENT_LABEL[agent]} to do something…`}
        className="max-h-60 min-h-16 resize-none border-0 bg-transparent p-1 shadow-none focus-visible:ring-0 dark:bg-transparent"
      />
      <div className="flex items-center gap-2 pt-1">
        {onAgentChange ? (
          <div className="flex items-center rounded-md bg-secondary p-0.5" role="radiogroup" aria-label="Agent">
            {(['claude', 'codex'] as const).map((option) => (
              <button
                key={option}
                type="button"
                role="radio"
                aria-checked={agent === option}
                onClick={() => onAgentChange(option)}
                className={cn(
                  'flex h-5 items-center gap-1 rounded px-1.5 text-[11px] font-medium text-muted-foreground hover:text-foreground',
                  agent === option && 'bg-background text-foreground'
                )}
              >
                <AgentLogo agent={option} className="size-3" />
                {AGENT_LABEL[option]}
              </button>
            ))}
          </div>
        ) : (
          <span className="flex h-5 items-center gap-1 rounded bg-secondary px-1.5 text-[11px] font-medium">
            <AgentLogo agent={agent} className="size-3" />
            {AGENT_LABEL[agent]}
          </span>
        )}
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
            <Button size="icon-sm" variant="secondary" aria-label="Stop" onClick={onStop}>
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
