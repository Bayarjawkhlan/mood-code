import { Plural, Trans, useLingui } from '@lingui/react/macro'
import type { ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { Spinner } from '@/components/ui/spinner'
import { shortPath } from '@/features/skills/filter'
import { formatClock, useDateFormat } from '@/lib/dates'
import type { SyncProblem, SyncRatio } from '@/lib/ipc'
import { cn } from '@/lib/utils'
import {
  ChevronRightIcon,
  FileTextIcon,
  FolderIcon,
  LinkIcon,
  PlugIcon,
  RefreshCwIcon,
  SquareTerminalIcon,
  ZapIcon
} from 'lucide-react'
import { problemsOf } from '../filter'
import { useHub } from '../store'
import { loadSync, openSection, reviewProblems } from '../utils'
import { AgentTags } from './agent-tag'

const RING = 2 * Math.PI * 26

const SyncRing = ({ inSync, total }: { inSync: number; total: number }) => (
  <div className='relative size-[72px] shrink-0'>
    <svg viewBox='0 0 64 64' className='size-full -rotate-90' aria-hidden>
      <circle cx='32' cy='32' r='26' fill='none' strokeWidth='5' className='stroke-line2' />
      <circle
        cx='32'
        cy='32'
        r='26'
        fill='none'
        strokeWidth='5'
        strokeLinecap='round'
        strokeDasharray={RING}
        strokeDashoffset={total === 0 ? RING : RING * (1 - inSync / total)}
        className='stroke-ok'
      />
    </svg>
    <span className='absolute inset-0 flex items-center justify-center font-mono text-[15px] font-medium'>
      {inSync}/{total}
    </span>
  </div>
)

type ShareCardProps = { icon: ReactNode; title: ReactNode; ratio: SyncRatio; line: ReactNode }

const ShareCard = ({ icon, title, ratio, line }: ShareCardProps) => {
  const { using, of } = ratio
  return (
    <div className='flex flex-col gap-2 rounded-[3px] border border-line bg-panel p-3'>
      <div className='flex items-center gap-2 text-[13px] font-medium'>
        {icon}
        <span className='flex-1'>{title}</span>
        <span className='font-mono text-[11.5px] font-normal text-fg2'>
          <Trans>
            {using} of {of} agents
          </Trans>
        </span>
      </div>
      <div className='h-0.5 overflow-hidden rounded-full bg-line2'>
        <div className='h-full bg-foreground/70' style={{ width: of === 0 ? '0%' : `${(using / of) * 100}%` }} />
      </div>
      <p className='text-[12.5px] text-fg2'>{line}</p>
    </div>
  )
}

const uniqueNames = (problem: SyncProblem) => new Set(problem.items.flatMap((item) => item.names)).size

const ProblemText = ({ problem, home }: { problem: SyncProblem; home: string }) => {
  const count = uniqueNames(problem)
  const agents = problem.items.length
  const main = shortPath(`${home}/.agents/main.md`, home)
  switch (problem.kind) {
    case 'sharedInstructionsMissing':
      return (
        <>
          <span className='text-[13.5px]'>
            <Trans>Shared instructions file ({main}) is missing</Trans>
          </span>
          <span className='text-[12.5px] text-fg2'>
            <Trans>Agent Sync waits to write instruction pointers until it exists.</Trans>
          </span>
        </>
      )
    case 'skillsNotLinked':
      return (
        <>
          <span className='text-[13.5px]'>
            <Plural
              value={count}
              one='# shared skill is not linked everywhere'
              other='# shared skills are not linked everywhere'
            />
          </span>
          <span className='text-[12.5px] text-fg2'>
            <Trans>Agents with their own skills folder get a link to each shared skill.</Trans>
          </span>
        </>
      )
    case 'skillCopies':
      return (
        <>
          <span className='text-[13.5px]'>
            <Plural
              value={count}
              one='# skill is a copy instead of a link'
              other='# skills are copies instead of links'
            />
          </span>
          <span className='text-[12.5px] text-fg2'>
            <Trans>Copies go out of date when you edit the original.</Trans>
          </span>
        </>
      )
    case 'instructionsNotShared':
      return (
        <>
          <span className='text-[13.5px]'>
            <Plural
              value={agents}
              one="# agent's instructions don't point at the shared file"
              other="# agents' instructions don't point at the shared file"
            />
          </span>
          <span className='text-[12.5px] text-fg2'>
            <Trans>A line that points at {main} is added to each.</Trans>
          </span>
        </>
      )
    case 'mcpMissing':
      return (
        <>
          <span className='text-[13.5px]'>
            <Plural
              value={count}
              one='# shared MCP server is missing from some agents'
              other='# shared MCP servers are missing from some agents'
            />
          </span>
          <span className='text-[12.5px] text-fg2'>
            <Trans>Each is added to the agent’s own config file, in its format.</Trans>
          </span>
        </>
      )
    case 'hooksNotShared':
      return (
        <>
          <span className='text-[13.5px]'>
            <Plural
              value={agents}
              one="# agent's hooks don't call the shared scripts"
              other="# agents' hooks don't call the shared scripts"
            />
          </span>
          <span className='text-[12.5px] text-fg2'>
            <Trans>Point their hooks at the scripts in ~/.agents/hooks by hand.</Trans>
          </span>
        </>
      )
  }
}

const ProblemIcon = ({ problem }: { problem: SyncProblem }) => {
  const className = 'size-4'
  switch (problem.kind) {
    case 'sharedInstructionsMissing':
    case 'instructionsNotShared':
      return <FileTextIcon className={className} />
    case 'skillsNotLinked':
    case 'skillCopies':
      return <LinkIcon className={className} />
    case 'mcpMissing':
      return <PlugIcon className={className} />
    case 'hooksNotShared':
      return <SquareTerminalIcon className={className} />
  }
}

const FixLabel = ({ problem, sourceName }: { problem: SyncProblem; sourceName: string | null }) => {
  switch (problem.kind) {
    case 'sharedInstructionsMissing':
      return sourceName === null ? <Trans>Create…</Trans> : <Trans>Create from {sourceName}’s…</Trans>
    case 'skillsNotLinked':
      return <Trans>Link skills…</Trans>
    case 'skillCopies':
      return <Trans>Replace with links…</Trans>
    case 'instructionsNotShared':
      return <Trans>Add pointers…</Trans>
    case 'mcpMissing':
      return <Trans>Add servers…</Trans>
    case 'hooksNotShared':
      return <Trans>Open Hooks</Trans>
  }
}

export const OverviewSection = () => {
  const { t } = useLingui()
  const sync = useHub((state) => state.sync)
  const agents = useHub((state) => state.agents)
  const filter = useHub((state) => state.agent)
  const isChecking = useHub((state) => state.isChecking)
  useDateFormat()

  if (sync === null) {
    return (
      <div className='flex flex-1 items-center justify-center'>
        <Spinner />
      </div>
    )
  }

  const home = agents?.home ?? ''
  const total = sync.agents.length
  const outOfSync = sync.agents.filter((agent) => agent.problems > 0).length
  const problems = problemsOf(sync, filter)
  const fixable = sync.problems.filter((problem) => problem.fixable).map((problem) => problem.kind)
  const { skills, instructionFiles, hookScripts } = sync.shared
  const checkedAt = formatClock(sync.checkedAt)
  const nameOf = (id: string | null) => agents?.agents.find((agent) => agent.id === id)?.name ?? null
  return (
    <div className='min-h-0 flex-1 overflow-y-auto'>
      <div className='mx-auto flex max-w-5xl flex-col gap-6 px-8 py-6'>
        <section className='rounded-[3px] border border-line bg-panel'>
          <div className='flex items-start gap-5 p-5'>
            <SyncRing inSync={total - outOfSync} total={total} />
            <div className='flex min-w-0 flex-1 flex-col gap-1.5'>
              <h2 className='text-[19px] font-medium'>
                {outOfSync === 0 ? (
                  <Trans>All agents are in sync</Trans>
                ) : (
                  <Trans>
                    {outOfSync} of {total} agents are out of sync
                  </Trans>
                )}
              </h2>
              <p className='max-w-xl text-[13px] text-fg2'>
                <Trans>
                  Agent Sync makes every agent on this Mac use the same skills, instructions and hook scripts from one
                  shared folder.
                </Trans>
              </p>
            </div>
            <div className='flex shrink-0 flex-col items-end gap-1.5'>
              <Button disabled={fixable.length === 0} onClick={() => void reviewProblems(fixable)}>
                <Trans>Review and fix all…</Trans>
              </Button>
              <span className='font-mono text-[11px] text-muted-foreground'>
                <Trans>nothing changes until you approve</Trans>
              </span>
            </div>
          </div>
          <div className='flex items-center gap-3 border-t border-line px-5 py-2.5 font-mono text-[12px] text-fg2'>
            <FolderIcon className='size-3.5 shrink-0' />
            <span>{shortPath(sync.shared.path, home)}</span>
            <span className='flex-1 truncate'>
              <Plural value={skills} one='# skill' other='# skills' /> ·{' '}
              <Plural value={instructionFiles} one='# instruction file' other='# instruction files' /> ·{' '}
              <Plural value={hookScripts} one='# hook script' other='# hook scripts' />
            </span>
            <span className='text-muted-foreground'>
              <Trans>checked {checkedAt}</Trans>
            </span>
            <Button
              size='icon-xs'
              variant='ghost'
              aria-label={t`Check again`}
              disabled={isChecking}
              onClick={() => void loadSync()}
            >
              <RefreshCwIcon className={cn(isChecking && 'animate-spin')} />
            </Button>
          </div>
        </section>
        <section className='flex flex-col gap-3'>
          <div className='flex items-center gap-3'>
            <h3 className='label'>
              <Trans>What is shared</Trans>
            </h3>
            <span className='h-px flex-1 bg-line' />
            <span className='text-[12px] text-muted-foreground'>
              <Trans>how many agents use the shared copy</Trans>
            </span>
          </div>
          <div className='grid grid-cols-3 gap-3'>
            <ShareCard
              icon={<ZapIcon className='size-4' />}
              title={<Trans>Skills</Trans>}
              ratio={sync.skills}
              line={<Trans>Each agent gets a link to every shared skill.</Trans>}
            />
            <ShareCard
              icon={<FileTextIcon className='size-4' />}
              title={<Trans>Instructions</Trans>}
              ratio={sync.instructions}
              line={<Trans>Each agent is told to read your shared main.md.</Trans>}
            />
            <ShareCard
              icon={<SquareTerminalIcon className='size-4' />}
              title={<Trans>Hook scripts</Trans>}
              ratio={sync.hooks}
              line={<Trans>Hooks call the scripts in the shared folder.</Trans>}
            />
          </div>
        </section>
        <section className='flex flex-col gap-3'>
          <div className='flex items-center gap-3'>
            <h3 className='label'>
              <Plural value={problems.length} one='# thing to fix' other='# things to fix' />
            </h3>
            <span className='h-px flex-1 bg-line' />
            <span className='text-[12px] text-muted-foreground'>
              <Trans>one at a time, or all with the button above</Trans>
            </span>
          </div>
          {problems.length === 0 ? (
            <p className='text-[13px] text-fg2'>
              <Trans>Nothing to fix.</Trans>
            </p>
          ) : (
            <ul className='flex flex-col rounded-[3px] border border-line'>
              {problems.map((problem) => (
                <li
                  key={problem.kind}
                  className='flex items-center gap-4 border-b border-line px-4 py-3 last:border-b-0'
                >
                  <span className='flex size-8 shrink-0 items-center justify-center rounded-[3px] border border-line text-fg2'>
                    <ProblemIcon problem={problem} />
                  </span>
                  <div className='flex min-w-0 flex-1 flex-col gap-0.5'>
                    <ProblemText problem={problem} home={home} />
                  </div>
                  <AgentTags ids={problem.items.map((item) => item.agent)} />
                  <span className='font-mono text-[11.5px] text-muted-foreground'>
                    <Plural value={problem.items.length} one='# agent' other='# agents' />
                  </span>
                  <Button
                    size='sm'
                    variant='secondary'
                    onClick={() => (problem.fixable ? void reviewProblems([problem.kind]) : openSection('hooks'))}
                  >
                    <FixLabel problem={problem} sourceName={nameOf(problem.source)} />
                  </Button>
                  <ChevronRightIcon className='size-4 text-muted-foreground' />
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  )
}
