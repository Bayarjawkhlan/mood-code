import { Trans, useLingui } from '@lingui/react/macro'
import { CheckIcon, CopyIcon, SquareTerminalIcon } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'

import { Button } from '@/components/ui/button'
import { IconTooltip } from '@/features/shortcuts/components/icon-button'
import type { FormatterTool } from '@/lib/ipc'
import { cn } from '@/lib/utils'

import { runInTerminal } from '../utils'

type InstallCommandProps = { tool: FormatterTool; command: string; isCompact?: boolean; className?: string }

export const InstallCommand = ({ tool, command, isCompact = false, className }: InstallCommandProps) => {
  const { t } = useLingui()
  const [isCopied, setIsCopied] = useState(false)

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(command)
      setIsCopied(true)
      window.setTimeout(() => setIsCopied(false), 1500)
    } catch (error) {
      console.error('Could not copy the install command', error)
      toast.error(t`Could not copy the command`)
    }
  }

  return (
    <div className={cn('flex min-w-0 items-center gap-1 rounded-md border bg-muted/40 py-1 pr-1 pl-2.5', className)}>
      <code className="min-w-0 flex-1 truncate font-mono text-xs text-foreground" title={command}>
        {command}
      </code>
      <IconTooltip label={isCopied ? t`Copied` : t`Copy command`}>
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          aria-label={isCopied ? t`Copied` : t`Copy command`}
          onClick={() => void handleCopy()}
          className="text-muted-foreground hover:text-foreground"
        >
          {isCopied ? <CheckIcon /> : <CopyIcon />}
        </Button>
      </IconTooltip>
      {isCompact ? (
        <IconTooltip label={t`Run in terminal`}>
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            aria-label={t`Run in terminal`}
            onClick={() => runInTerminal(tool, command)}
            className="text-muted-foreground hover:text-foreground"
          >
            <SquareTerminalIcon />
          </Button>
        </IconTooltip>
      ) : (
        <Button type="button" variant="ghost" size="xs" onClick={() => runInTerminal(tool, command)}>
          <SquareTerminalIcon />
          <Trans>Run in terminal</Trans>
        </Button>
      )}
    </div>
  )
}
