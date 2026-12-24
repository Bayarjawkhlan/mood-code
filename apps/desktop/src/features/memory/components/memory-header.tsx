import { Plural, Trans, useLingui } from '@lingui/react/macro'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { PageHeader } from '@/features/shell/components/page-header'
import { PlusIcon, ScrollTextIcon, SearchIcon, WaypointsIcon } from 'lucide-react'
import { useMemory } from '../store'
import type { MemoryView } from '../types'

export const MemoryHeader = ({ count, view }: { count: number | null; view: MemoryView }) => {
  const { t } = useLingui()
  const query = useMemory((state) => state.query)
  const setQuery = useMemory((state) => state.setQuery)
  const selectedFolder = useMemory((state) => state.selectedFolder)
  const setDraft = useMemory((state) => state.setDraft)
  const setView = useMemory((state) => state.setView)

  // Pressing the chosen side again gives an empty value. It still counts: beside a full-page note it picks Notes.
  const handleViewChange = (next: string) => {
    setView(next === 'notes' || next === 'graph' ? next : view)
  }

  return (
    <PageHeader>
      <div className='flex min-w-0 flex-1 flex-col'>
        <h1 className='text-lg leading-6 font-semibold text-foreground'>
          <Trans>Memory</Trans>
        </h1>
        <p className='font-mono text-[11.5px] text-muted-foreground'>
          <Trans>A Markdown vault your agents keep</Trans>
          {count !== null ? (
            <>
              {' · '}
              <Plural value={count} one='# note' other='# notes' />
            </>
          ) : null}
        </p>
      </div>
      <ToggleGroup
        type='single'
        variant='outline'
        size='sm'
        spacing={0}
        value={view}
        onValueChange={handleViewChange}
        aria-label={t`Show memory as`}
      >
        <ToggleGroupItem value='notes' className='h-7 gap-1.5 px-2.5 text-[13px]'>
          <ScrollTextIcon className='size-3.5' />
          <Trans>Notes</Trans>
        </ToggleGroupItem>
        <ToggleGroupItem value='graph' className='h-7 gap-1.5 px-2.5 text-[13px]'>
          <WaypointsIcon className='size-3.5' />
          <Trans>Graph</Trans>
        </ToggleGroupItem>
      </ToggleGroup>
      <div className='relative w-56 shrink-0'>
        <SearchIcon className='pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground' />
        <Input
          aria-label={t`Search memory notes`}
          placeholder={t`Search notes`}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          spellCheck={false}
          autoComplete='off'
          className='h-7 pl-8 md:text-[13px]'
        />
      </div>
      <Button variant='outline' size='sm' onClick={() => setDraft({ kind: 'new', folder: selectedFolder })}>
        <PlusIcon data-icon='inline-start' />
        <Trans>New note</Trans>
      </Button>
    </PageHeader>
  )
}
