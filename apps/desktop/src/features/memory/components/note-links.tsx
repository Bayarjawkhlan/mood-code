import { Trans, useLingui } from '@lingui/react/macro'
import { useEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { useBots } from '@/features/bots/store'
import { ipc } from '@/lib/ipc'
import type { MemoryBacklink } from '@/lib/ipc'
import { cn } from '@/lib/utils'
import { ChevronRightIcon, LinkIcon } from 'lucide-react'
import { GRAPH_DEFAULTS, NOTE_GRAPH_STEPS } from '../constants'
import { around, botSoulLinks, visibleGraph } from '../graph'
import { useMemory } from '../store'
import type { NoteSection, VaultView } from '../types'
import { useGraphCanvas } from '../use-graph-canvas'
import { useNoteName } from '../use-note-name'
import { linkMemoryNote, openNote, reasonText, vaultColors } from '../utils'
import { SoulAvatars } from './soul-avatars'

type NoteLinksProps = { path: string; vault: VaultView; showsGraph: boolean }

export const NoteLinks = ({ path, vault, showsGraph }: NoteLinksProps) => {
  const withName = useNoteName()
  const [linkedFrom, setLinkedFrom] = useState<{ path: string; links: Array<MemoryBacklink> } | null>(null)

  useEffect(() => {
    let isCurrent = true
    ipc
      .memoryBacklinks(path)
      .then((links) => {
        if (isCurrent) setLinkedFrom({ path, links })
      })
      .catch((error: unknown) => console.error('Could not read the links to a note', error))
    return () => {
      isCurrent = false
    }
  }, [path, vault])

  const links = linkedFrom?.path === path ? linkedFrom.links.map(withName) : null
  const related = vault.graph.lines.flatMap((line) => {
    if (line.kind !== 'related' || (line.from !== path && line.to !== path)) return []
    const other = vault.graph.notes.find((note) => note.path === (line.from === path ? line.to : line.from))
    return other ? [{ note: other, reason: reasonText(line.reason, path) }] : []
  })
  return (
    <div className='flex flex-col gap-3 border-t border-line pt-4'>
      {showsGraph ? <NoteGraph path={path} vault={vault} /> : null}
      <Section id='linkedFrom' title={<Trans>Linked from</Trans>} count={links?.length ?? 0}>
        {links?.length === 0 ? (
          <Quiet>
            <Trans>No other note links here yet.</Trans>
          </Quiet>
        ) : (
          <ul className='flex flex-col gap-0.5'>
            {links?.map((link) => (
              <li key={link.path}>
                <button
                  type='button'
                  onClick={() => openNote(link.path)}
                  className='flex w-full flex-col gap-0.5 rounded-sm px-2 py-1.5 text-left hover:bg-raise'
                >
                  <span className='text-[13px] font-medium'>{link.title}</span>
                  {link.lines.map((line, index) => (
                    <span key={index} className='text-xs break-words text-muted-foreground'>
                      {line.before}
                      <span className='text-foreground'>{line.text}</span>
                      {line.after}
                    </span>
                  ))}
                </button>
              </li>
            ))}
          </ul>
        )}
      </Section>
      <Section id='related' title={<Trans>Related</Trans>} count={related.length}>
        {related.length === 0 ? (
          <Quiet>
            <Trans>No note shares a tag or a subject with this one.</Trans>
          </Quiet>
        ) : (
          <ul className='flex flex-col gap-0.5'>
            {related.map(({ note, reason }) => (
              <RelatedNote key={note.path} path={path} other={note} reason={reason} />
            ))}
          </ul>
        )}
      </Section>
    </div>
  )
}

const RelatedNote = ({
  path,
  other,
  reason
}: {
  path: string
  other: { path: string; title: string }
  reason: string
}) => {
  const { t } = useLingui()
  const [isLinking, setIsLinking] = useState(false)

  const handleLink = async () => {
    setIsLinking(true)
    await linkMemoryNote(path, other.path)
    setIsLinking(false)
  }

  const { title } = other
  return (
    <li className='flex items-center gap-2 rounded-sm pr-1 hover:bg-raise'>
      <button
        type='button'
        onClick={() => openNote(other.path)}
        className='flex min-w-0 flex-1 flex-col gap-0.5 px-2 py-1.5 text-left'
      >
        <span className='truncate text-[13px] font-medium'>{title}</span>
        <span className='truncate text-xs text-muted-foreground'>{reason}</span>
      </button>
      <Button
        variant='outline'
        size='sm'
        aria-label={t`Link to ${title}`}
        disabled={isLinking}
        onClick={() => void handleLink()}
      >
        <LinkIcon data-icon='inline-start' />
        <Trans>Link</Trans>
      </Button>
    </li>
  )
}

const Quiet = ({ children }: { children: ReactNode }) => (
  <p className='px-2 py-1 text-xs text-muted-foreground'>{children}</p>
)

type SectionProps = { id: NoteSection; title: ReactNode; count?: number; actions?: ReactNode; children: ReactNode }

const Section = ({ id, title, count, actions, children }: SectionProps) => {
  const isOpen = useMemory((state) => !state.folded.includes(id))
  const toggleSection = useMemory((state) => state.toggleSection)

  return (
    <section className='flex flex-col gap-1'>
      <div className='flex h-7 items-center gap-2'>
        <button
          type='button'
          aria-expanded={isOpen}
          onClick={() => toggleSection(id)}
          className='-ml-1 flex h-7 flex-1 items-center gap-1 rounded-sm px-1 label hover:text-foreground'
        >
          <ChevronRightIcon className={cn('size-3.5 transition-transform', isOpen && 'rotate-90')} />
          {title}
          {count ? <span className='tabular-nums'>{count}</span> : null}
        </button>
        {isOpen ? actions : null}
      </div>
      {isOpen ? children : null}
    </section>
  )
}

const NoteGraph = ({ path, vault }: { path: string; vault: VaultView }) => {
  const { t } = useLingui()
  const steps = useMemory((state) => state.noteGraphSteps)

  return (
    <Section
      id='graph'
      title={<Trans>Note graph</Trans>}
      actions={
        <ToggleGroup
          type='single'
          size='sm'
          value={String(steps)}
          onValueChange={(next) => {
            const chosen = NOTE_GRAPH_STEPS.find((option) => String(option) === next)
            if (chosen) useMemory.setState({ noteGraphSteps: chosen })
          }}
          aria-label={t`Steps away from this note`}
        >
          {NOTE_GRAPH_STEPS.map((option) => (
            <ToggleGroupItem
              key={option}
              value={String(option)}
              aria-label={t`Steps: ${option}`}
              className='h-6 min-w-6 px-1.5 font-mono text-[11px]'
            >
              {option}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      }
    >
      <NoteGraphCanvas path={path} vault={vault} steps={steps} />
    </Section>
  )
}

const NoteGraphCanvas = ({ path, vault, steps }: { path: string; vault: VaultView; steps: number }) => {
  const bots = useBots((state) => state.bots)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const avatarsRef = useRef<HTMLDivElement>(null)
  const graph = useMemo(
    () => around(visibleGraph(vault.graph, GRAPH_DEFAULTS, null, botSoulLinks(bots, vault.projects)), path, steps),
    [vault, path, steps, bots]
  )
  const colors = useMemo(() => vaultColors(vault), [vault])

  useGraphCanvas(canvasRef, {
    isSmall: true,
    avatarsRef,
    graph,
    settings: GRAPH_DEFAULTS,
    colors,
    selected: path,
    matches: null,
    onOpen: openNote,
    onBackground: () => {}
  })

  // The lists under it say the same in words, so a screen reader skips the picture.
  return (
    <div aria-hidden className='h-60 overflow-hidden rounded-md border border-line'>
      <SoulAvatars hostRef={avatarsRef} vault={vault} />
      <canvas ref={canvasRef} className='block size-full' />
    </div>
  )
}
