import { Trans, useLingui } from '@lingui/react/macro'
import { useNavigate } from '@tanstack/react-router'
import { StatusRing } from '@/components/status-ring'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { IconTooltip } from '@/features/shortcuts/components/icon-button'
import type { SubThread } from '@/features/workspace/types'
import { runningSubagents } from '@/features/workspace/utils'
import { BotIcon, MessageCircleQuestionIcon } from 'lucide-react'
import { SubThreadStatusBadge } from './sub-thread-status'

type SubThreadsButtonProps = { threadId: string; subThreads: Array<SubThread> }

export const SubThreadsButton = ({ threadId, subThreads }: SubThreadsButtonProps) => {
  const { t } = useLingui()
  const navigate = useNavigate()

  const count = subThreads.length
  if (count === 0) return null

  const running = runningSubagents({ subThreads })
  const label = running > 0 ? t`Sub-threads · ${count} · ${running} running` : t`Sub-threads · ${count}`
  return (
    <DropdownMenu>
      <IconTooltip label={label}>
        <DropdownMenuTrigger asChild>
          <Button
            variant='ghost'
            size='xs'
            aria-label={label}
            className='h-7 gap-1.5 px-1.5 font-mono text-[11.5px] text-muted-foreground tabular-nums hover:text-foreground'
          >
            <StatusRing state={running > 0 ? 'working' : 'subThread'} className='size-3.5' />
            {count}
          </Button>
        </DropdownMenuTrigger>
      </IconTooltip>
      <DropdownMenuContent align='end' className='w-80'>
        <DropdownMenuGroup>
          <DropdownMenuLabel className='label'>
            <Trans>Sub-threads</Trans>
          </DropdownMenuLabel>
          {subThreads.map((sub) => {
            const Icon = sub.kind === 'side' ? MessageCircleQuestionIcon : BotIcon
            return (
              <DropdownMenuItem
                key={sub.id}
                onSelect={() =>
                  void navigate({ to: '/threads/$threadId/$subThreadId', params: { threadId, subThreadId: sub.id } })
                }
              >
                <Icon />
                <span className='min-w-0 flex-1 truncate'>{sub.kind === 'side' ? t`Side question` : sub.title}</span>
                <SubThreadStatusBadge status={sub.status} />
              </DropdownMenuItem>
            )
          })}
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
