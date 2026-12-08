import { Trans, useLingui } from '@lingui/react/macro'
import { useMemo, useState } from 'react'
import type { ReactNode } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { IconTooltip } from '@/features/shortcuts/components/icon-button'
import { CheckIcon, CopyIcon, PlayIcon } from 'lucide-react'
import { runShellCommand, shellCommand, usePathScope } from '../utils'

type CodeBlockFrameProps = { code: string; language: string; children: ReactNode }

export const CodeBlockFrame = ({ code, language, children }: CodeBlockFrameProps) => {
  const { t } = useLingui()

  const scope = usePathScope()

  const [isCopied, setIsCopied] = useState(false)

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(code.replace(/\n$/, ''))
      setIsCopied(true)
      window.setTimeout(() => setIsCopied(false), 1500)
    } catch (error) {
      console.error('Could not copy the code', error)
      toast.error(t`Could not copy the code`)
    }
  }

  const command = useMemo(() => shellCommand(code, language), [code, language])
  const copyLabel = isCopied ? t`Copied` : t`Copy`
  return (
    <div className='group/code relative'>
      {children}
      <div className='absolute top-1 right-1 flex items-center gap-0.5 rounded-md bg-muted opacity-0 transition-opacity group-focus-within/code:opacity-100 group-hover/code:opacity-100'>
        {command !== null && scope ? (
          <Button
            type='button'
            variant='ghost'
            size='xs'
            onClick={() => runShellCommand(command, scope)}
            className='text-muted-foreground hover:text-foreground'
          >
            <PlayIcon />
            <Trans>Run</Trans>
          </Button>
        ) : null}
        <IconTooltip label={copyLabel}>
          <Button
            type='button'
            variant='ghost'
            size='icon-xs'
            aria-label={copyLabel}
            onClick={() => void handleCopy()}
            className='text-muted-foreground hover:text-foreground'
          >
            {isCopied ? <CheckIcon /> : <CopyIcon />}
          </Button>
        </IconTooltip>
      </div>
    </div>
  )
}
