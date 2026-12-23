import { Trans, useLingui } from '@lingui/react/macro'
import { useEffect, useId, useRef, useState } from 'react'
import type { KeyboardEvent } from 'react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { Kbd } from '@/components/ui/kbd'
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { choiceProvider, newThreadChoice } from '@/features/threads/utils'
import { searchText, useTranslate } from '@/lib/i18n'
import { cn } from '@/lib/utils'
import { ChevronLeftIcon, LinkIcon, PlusIcon, SearchIcon, XIcon } from 'lucide-react'
import { needsSetup } from '../connectors'
import { pluginBotFace, usePluginBots } from '../plugin-templates'
import type { PluginBotTemplate } from '../plugin-templates'
import { useConnectorFacts } from '../setup'
import { useBots } from '../store'
import { BOT_TEMPLATES, searchPluginBots, searchTemplates } from '../templates'
import { TEMPLATE_CATEGORIES } from '../templates/constants'
import type { BotTemplate, TemplateCategory } from '../types'
import { BotAvatar } from './bot-avatar'
import { PluginBotDetail } from './plugin-bot-detail'
import { TemplateDetail } from './template-detail'

// The width the detail column needs beside the list; the `@min-[52rem]` classes below are the same number.
const TWO_COLUMNS_PX = 832

const ALL = 'all'
const PLUGINS = 'plugins'

type Entry = { id: string } & ({ kind: 'own'; template: BotTemplate } | { kind: 'plugin'; bot: PluginBotTemplate })

export const TemplateGallery = ({ onClose }: { onClose: () => void }) => {
  const { t } = useLingui()
  const translate = useTranslate()

  const lastId = useBots((state) => state.templateId)
  const setLastId = useBots((state) => state.setTemplateId)
  const setDialog = useBots((state) => state.setDialog)
  const [agent] = useState(() => choiceProvider(newThreadChoice()))
  const facts = useConnectorFacts(agent)
  const pluginBots = usePluginBots()

  const contentRef = useRef<HTMLDivElement>(null)
  const searchRef = useRef<HTMLInputElement>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const listId = useId()
  const [query, setQuery] = useState('')
  const [category, setCategory] = useState<TemplateCategory | typeof PLUGINS | null>(null)
  const [isDetailOpen, setIsDetailOpen] = useState(false)

  const own = category === PLUGINS ? [] : searchTemplates(BOT_TEMPLATES, query, category, searchText)
  const fromPlugins = category === null || category === PLUGINS ? searchPluginBots(pluginBots, query) : []
  const shown: Array<Entry> = [
    ...own.map((template): Entry => ({ id: template.id, kind: 'own', template })),
    ...fromPlugins.map((bot): Entry => ({ id: `plugin:${bot.key}`, kind: 'plugin', bot }))
  ]
  const groups = [
    ...TEMPLATE_CATEGORIES.map((item) => ({
      id: item.id,
      label: translate(item.label),
      entries: shown.filter((entry) => entry.kind === 'own' && entry.template.category === item.id)
    })),
    { id: PLUGINS, label: t`From plugins`, entries: shown.filter((entry) => entry.kind === 'plugin') }
  ]
  const selected = shown.find((entry) => entry.id === lastId) ?? shown[0] ?? null
  const rowId = (entry: Entry) => `${listId}-${entry.id}`

  useEffect(() => {
    if (selected) document.getElementById(rowId(selected))?.scrollIntoView({ block: 'nearest' })
    // Only on opening: later the row the user picked is already in view.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const isNarrow = () => (contentRef.current?.clientWidth ?? TWO_COLUMNS_PX) < TWO_COLUMNS_PX

  const handleSearch = (text: string) => {
    setQuery(text)
    setLastId(null)
    listRef.current?.scrollTo({ top: 0 })
  }

  const handleCategory = (value: string) => {
    setCategory(value === PLUGINS ? PLUGINS : (TEMPLATE_CATEGORIES.find((item) => item.id === value)?.id ?? null))
    setLastId(null)
    listRef.current?.scrollTo({ top: 0 })
  }

  const handleUse = (entry: Entry) => {
    setLastId(entry.id)
    if (entry.kind === 'own') setDialog({ kind: 'create', source: { kind: 'template', templateId: entry.id } })
    else if (entry.bot.loaded && 'found' in entry.bot.loaded)
      setDialog({ kind: 'review', found: entry.bot.loaded.found, from: 'gallery' })
  }

  const handlePick = (entry: Entry) => {
    setLastId(entry.id)
    if (isNarrow()) setIsDetailOpen(true)
  }

  const handleBack = () => {
    setIsDetailOpen(false)
    requestAnimationFrame(() => searchRef.current?.focus())
  }

  const handleBlank = (name: string) => setDialog({ kind: 'create', source: { kind: 'blank', name } })

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    // Enter that ends an input method's word belongs to the word.
    if (event.defaultPrevented || event.nativeEvent.isComposing || isDetailOpen) return
    const target = event.target
    const isSearching = target === searchRef.current
    if (event.key === '/' && !isSearching) {
      event.preventDefault()
      searchRef.current?.focus()
      return
    }
    const isInList = target instanceof HTMLElement && target.getAttribute('role') === 'option'
    if (!selected || !(isSearching || isInList)) return
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      const at = shown.indexOf(selected) + (event.key === 'ArrowDown' ? 1 : -1)
      const next = shown[Math.min(shown.length - 1, Math.max(0, at))]
      if (!next) return
      setLastId(next.id)
      document.getElementById(rowId(next))?.scrollIntoView({ block: 'nearest' })
      if (isInList) document.getElementById(rowId(next))?.focus()
    } else if (event.key === 'Enter') {
      event.preventDefault()
      if (isNarrow()) setIsDetailOpen(true)
      else handleUse(selected)
    }
  }

  const wanted = query.trim()
  return (
    <Dialog open onOpenChange={(open) => (open ? null : onClose())}>
      <DialogContent
        ref={contentRef}
        showCloseButton={false}
        onKeyDown={handleKeyDown}
        onOpenAutoFocus={(event) => {
          event.preventDefault()
          searchRef.current?.focus()
        }}
        onEscapeKeyDown={(event) => {
          if (isDetailOpen && isNarrow()) {
            event.preventDefault()
            handleBack()
          } else if (query !== '') {
            event.preventDefault()
            handleSearch('')
          }
        }}
        className='@container flex h-[min(780px,calc(100dvh-2rem))] w-[min(1080px,calc(100vw-2rem))] max-w-none flex-col gap-0 overflow-hidden p-0 sm:max-w-none'
      >
        <header className='flex shrink-0 flex-wrap items-center gap-2 border-b border-line px-4 py-3 @min-[52rem]:px-6'>
          {isDetailOpen ? (
            <Button size='sm' variant='ghost' className='-ml-2 @min-[52rem]:hidden' onClick={handleBack}>
              <ChevronLeftIcon data-icon='inline-start' />
              <Trans>All templates</Trans>
            </Button>
          ) : null}
          <DialogTitle className={cn('mr-auto', isDetailOpen && '@max-[52rem]:sr-only')}>
            <Trans>Bot templates</Trans>
          </DialogTitle>
          <DialogDescription className='sr-only'>
            <Trans>Pick a template for a new bot, or start with a blank one.</Trans>
          </DialogDescription>
          <span className={cn('flex-1 @min-[52rem]:hidden', !isDetailOpen && 'hidden')} />
          <Button size='sm' variant='ghost' onClick={() => setDialog({ kind: 'import' })}>
            <LinkIcon data-icon='inline-start' />
            <Trans>From a link or file</Trans>
          </Button>
          <Button size='sm' variant='outline' onClick={() => handleBlank('')}>
            <PlusIcon data-icon='inline-start' />
            <Trans>Blank bot</Trans>
          </Button>
          <DialogClose asChild>
            <Button size='icon-sm' variant='ghost' aria-label={t`Close`}>
              <XIcon />
            </Button>
          </DialogClose>
        </header>
        <div className='flex min-h-0 flex-1'>
          <div className={cn('flex min-w-0 flex-1 flex-col', isDetailOpen && '@max-[52rem]:hidden')}>
            <div className='flex shrink-0 items-center gap-2 px-4 py-3 @min-[52rem]:px-6'>
              <div className='flex h-8 min-w-0 flex-1 items-center gap-2 input-field px-2.5'>
                <SearchIcon aria-hidden className='size-3.5 shrink-0 text-muted-foreground' />
                <input
                  ref={searchRef}
                  value={query}
                  onChange={(event) => handleSearch(event.target.value)}
                  placeholder={t`Search templates`}
                  aria-label={t`Search templates`}
                  role='combobox'
                  aria-expanded
                  aria-controls={listId}
                  aria-activedescendant={selected ? rowId(selected) : undefined}
                  spellCheck={false}
                  autoComplete='off'
                  className='min-w-0 flex-1 bg-transparent text-[13px] outline-none placeholder:text-muted-foreground'
                />
                {query === '' ? <Kbd>/</Kbd> : null}
              </div>
              <Select value={category ?? ALL} onValueChange={handleCategory}>
                <SelectTrigger size='sm' aria-label={t`Category`} className='h-8 w-44 shrink-0 @max-[30rem]:w-32'>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    <SelectItem value={ALL}>
                      <Trans>All categories</Trans>
                    </SelectItem>
                    {TEMPLATE_CATEGORIES.map((item) => (
                      <SelectItem key={item.id} value={item.id}>
                        {translate(item.label)}
                      </SelectItem>
                    ))}
                    {pluginBots.length > 0 ? (
                      <SelectItem value={PLUGINS}>
                        <Trans>From plugins</Trans>
                      </SelectItem>
                    ) : null}
                  </SelectGroup>
                </SelectContent>
              </Select>
            </div>
            {selected ? (
              <div
                ref={listRef}
                id={listId}
                role='listbox'
                aria-label={t`Bot templates`}
                className='min-h-0 flex-1 scroll-pt-8 overflow-y-auto px-2 pb-3 @min-[52rem]:px-4'
              >
                {groups.map((group) =>
                  group.entries.length === 0 ? null : (
                    <div key={group.id} role='group' aria-label={group.label}>
                      <p aria-hidden className='sticky top-0 z-1 bg-popover px-2 pt-2.5 pb-1.5 label'>
                        {group.label}
                      </p>
                      {group.entries.map((entry) => (
                        <TemplateRow
                          key={entry.id}
                          id={rowId(entry)}
                          entry={entry}
                          isSelected={entry === selected}
                          needsSetup={entry.kind === 'own' && needsSetup(entry.template, facts)}
                          onPick={handlePick}
                          onUse={handleUse}
                        />
                      ))}
                    </div>
                  )
                )}
              </div>
            ) : (
              <div className='flex min-h-0 flex-1 flex-col items-center justify-center gap-3 px-6 pb-16 text-center'>
                <BotAvatar face={{ type: 'drawn', character: 'curious', color: 'gray' }} size='2xl' />
                <p className='text-[13.5px] wrap-anywhere'>
                  <Trans>No template matches “{wanted}”.</Trans>
                </p>
                <Button variant='secondary' onClick={() => handleBlank(wanted)} className='max-w-full'>
                  <PlusIcon data-icon='inline-start' />
                  <span className='truncate'>
                    <Trans>Blank bot named “{wanted}”</Trans>
                  </span>
                </Button>
              </div>
            )}
          </div>
          {selected ? (
            <div
              className={cn(
                'min-w-0 border-line @min-[52rem]:flex @min-[52rem]:w-[27rem] @min-[52rem]:shrink-0 @min-[52rem]:border-l',
                isDetailOpen ? 'flex @max-[52rem]:flex-1' : 'hidden'
              )}
            >
              {selected.kind === 'own' ? (
                <TemplateDetail
                  key={`${selected.id}:${isDetailOpen}`}
                  template={selected.template}
                  facts={facts}
                  isFocused={isDetailOpen}
                  onUse={() => handleUse(selected)}
                />
              ) : (
                <PluginBotDetail
                  key={`${selected.id}:${isDetailOpen}`}
                  bot={selected.bot}
                  isFocused={isDetailOpen}
                  onReview={() => handleUse(selected)}
                />
              )}
            </div>
          ) : null}
        </div>
      </DialogContent>
    </Dialog>
  )
}

type TemplateRowProps = {
  id: string
  entry: Entry
  isSelected: boolean
  needsSetup: boolean
  onPick: (entry: Entry) => void
  onUse: (entry: Entry) => void
}

const TemplateRow = ({ id, entry, isSelected, needsSetup: isMissing, onPick, onUse }: TemplateRowProps) => {
  const translate = useTranslate()

  const row =
    entry.kind === 'own'
      ? { name: translate(entry.template.name), line: translate(entry.template.line), face: entry.template.face }
      : { name: entry.bot.template.title, line: entry.bot.template.description, face: pluginBotFace(entry.bot) }
  return (
    <div
      id={id}
      role='option'
      aria-selected={isSelected}
      tabIndex={isSelected ? 0 : -1}
      onClick={() => onPick(entry)}
      onDoubleClick={() => onUse(entry)}
      className={cn(
        'flex cursor-default items-center gap-3 rounded-[3px] px-2 py-2 focus-ring hover:bg-raise/60',
        isSelected && 'bg-raise shadow-[inset_2px_0_0_var(--color-foreground)] hover:bg-raise'
      )}
    >
      <BotAvatar face={row.face} size='lg' className='size-8' />
      <span className='flex min-w-0 flex-1 flex-col'>
        <span className='truncate text-[13.5px] font-medium'>{row.name}</span>
        <span className='line-clamp-2 text-[12.5px] text-muted-foreground'>{row.line}</span>
      </span>
      {entry.kind === 'plugin' ? (
        <span className='max-w-28 shrink-0 truncate rounded-[3px] border border-line px-1.5 py-0.5 text-[11.5px] text-muted-foreground'>
          {entry.bot.pluginName}
        </span>
      ) : null}
      {isMissing ? (
        <span className='shrink-0 rounded-[3px] border border-line px-1.5 py-0.5 text-[11.5px] text-warn'>
          <Trans>Needs setup</Trans>
        </span>
      ) : null}
    </div>
  )
}
