import { Plural, Trans } from '@lingui/react/macro'
import { Button } from '@/components/ui/button'
import { runHeldReports, useHeldReports } from '../utils'

type HeldReportsProps = { threadId: string }

export const HeldReports = ({ threadId }: HeldReportsProps) => {
  const held = useHeldReports(threadId)

  if (!held) return null

  const { name, count } = held
  return (
    <div
      role='status'
      className='mb-2 flex items-center gap-3 rounded-[3px] border border-line2 py-1.5 pr-1.5 pl-3 text-[13px] text-fg2'
    >
      <span className='min-w-0 flex-1'>
        <Plural
          value={count}
          one={`# report waits for ${name}. Your own messages leave it out.`}
          other={`# reports wait for ${name}. Your own messages leave them out.`}
        />
      </span>
      <Button size='xs' variant='secondary' onClick={() => runHeldReports(threadId)}>
        <Trans>Continue for {name}</Trans>
      </Button>
    </div>
  )
}
