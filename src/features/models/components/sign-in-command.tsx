import { CheckIcon, CopyIcon } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'

import { Button } from '@/components/ui/button'
import { IconTooltip } from '@/features/shortcuts/components/icon-button'
import { cn } from '@/lib/utils'

type SignInCommandProps = { command: string; className?: string }

export const SignInCommand = ({ command, className }: SignInCommandProps) => {
  const [isCopied, setIsCopied] = useState(false)

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(command)
      setIsCopied(true)
      window.setTimeout(() => setIsCopied(false), 1500)
    } catch (error) {
      console.error('Could not copy the sign-in command', error)
      toast.error('Could not copy the command')
    }
  }

  return (
    <div className={cn('flex items-center gap-1 rounded-md border bg-muted/40 py-1 pr-1 pl-2.5', className)}>
      <code className="min-w-0 flex-1 truncate font-mono text-xs text-foreground" title={command}>
        {command}
      </code>
      <IconTooltip label={isCopied ? 'Copied' : 'Copy command'}>
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          aria-label={isCopied ? 'Copied' : 'Copy command'}
          onClick={() => void handleCopy()}
          className="text-muted-foreground hover:text-foreground"
        >
          {isCopied ? <CheckIcon /> : <CopyIcon />}
        </Button>
      </IconTooltip>
    </div>
  )
}
