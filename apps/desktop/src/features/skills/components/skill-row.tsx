import { Plural } from '@lingui/react/macro'
import { Badge } from '@/components/ui/badge'
import { MEDIUM_DATE, formatDate, useDateFormat } from '@/lib/dates'
import { useTranslate } from '@/lib/i18n'
import type { Skill } from '@/lib/ipc'
import { AGENT_LABELS } from '../constants'
import { sourceName } from '../utils'

type SkillRowProps = { skill: Skill; onOpen: () => void }

export const SkillRow = ({ skill, onOpen }: SkillRowProps) => {
  const translate = useTranslate()
  useDateFormat()

  const copies = skill.copies.length + 1
  const agents = skill.agents.map((agent) => translate(AGENT_LABELS[agent])).join(', ')
  return (
    <li>
      <button
        type='button'
        onClick={onOpen}
        className='flex w-full items-center gap-4 rounded-lg px-3 py-2 text-left hover:bg-accent/60 focus-visible:bg-accent/60 focus-visible:outline-none'
      >
        <span className='flex min-w-0 flex-1 flex-col gap-0.5'>
          <span className='flex min-w-0 items-center gap-2'>
            <span className='truncate text-[13px] font-medium'>{skill.name}</span>
            {copies > 1 ? (
              <Badge variant='outline' className='h-4 px-1.5 text-[11px] text-muted-foreground'>
                <Plural value={copies} one='# copy' other='# copies' />
              </Badge>
            ) : null}
          </span>
          <span className='truncate text-xs text-muted-foreground'>{skill.description}</span>
        </span>
        <span className='hidden w-32 shrink-0 truncate text-xs text-muted-foreground md:block'>
          {sourceName(skill.source)}
        </span>
        <span className='hidden w-40 shrink-0 truncate text-xs text-muted-foreground lg:block' title={agents}>
          {agents}
        </span>
        <span className='w-24 shrink-0 text-right text-xs text-muted-foreground tabular-nums'>
          {skill.updatedAt > 0 ? formatDate(skill.updatedAt, MEDIUM_DATE) : null}
        </span>
      </button>
    </li>
  )
}
