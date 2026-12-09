import { useLingui } from '@lingui/react/macro'
import { useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { IconTooltip } from '@/features/shortcuts/components/icon-button'
import { cn } from '@/lib/utils'
import { CheckIcon, CopyIcon, SquareTerminalIcon } from 'lucide-react'

type CommandRowProps = { command: string; onRun?: () => void; className?: string }

export const CommandRow = ({ command, onRun, className }: CommandRowProps) => {
  const { t } = useLingui()
  const [isCopied, setIsCopied] = useState(false)

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(command)
      setIsCopied(true)
      window.setTimeout(() => setIsCopied(false), 1500)
    } catch (error) {
      console.error('Could not copy the command', error)
      toast.error(t`Could not copy the command`)
    }
  }

  return (
    <div className={cn('flex min-w-0 items-center gap-1 rounded-md border bg-muted/40 py-1 pr-1 pl-2.5', className)}>
      <code className='min-w-0 flex-1 truncate font-mono text-xs text-foreground select-text' title={command}>
        {command}
      </code>
      <IconTooltip label={isCopied ? t`Copied` : t`Copy command`}>
        <Button
          type='button'
          variant='ghost'
          size='icon-xs'
          aria-label={isCopied ? t`Copied` : t`Copy command`}
          onClick={() => void handleCopy()}
          className='text-muted-foreground hover:text-foreground'
        >
          {isCopied ? <CheckIcon /> : <CopyIcon />}
        </Button>
      </IconTooltip>
      {onRun ? (
        <IconTooltip label={t`Run in terminal`}>
          <Button
            type='button'
            variant='ghost'
            size='icon-xs'
            aria-label={t`Run in terminal`}
            onClick={onRun}
            className='text-muted-foreground hover:text-foreground'
          >
            <SquareTerminalIcon />
          </Button>
        </IconTooltip>
      ) : null}
    </div>
  )
}
