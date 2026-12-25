import { plural } from '@lingui/core/macro'
import { Trans, useLingui } from '@lingui/react/macro'
import { useState } from 'react'
import type { ComponentProps, FocusEvent, KeyboardEvent } from 'react'
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from '@/components/ui/command'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
// Registers the command; without this import it never reaches the registry.
import '@/features/code-suggestions/commands'
import { BarDetails } from '@/features/code-suggestions/components/bar-details'
import { BarIcon } from '@/features/code-suggestions/components/bar-icon'
import { barStateOf } from '@/features/code-suggestions/rules'
import { isSetUp } from '@/features/code-suggestions/setup'
import { useCodeSuggestions } from '@/features/code-suggestions/store'
import type { OffReason } from '@/features/code-suggestions/types'
import { offProjectOf } from '@/features/code-suggestions/utils'
import { isRemotePath } from '@/features/environments/mirror'
import { EDITOR_INDENT_OPTIONS } from '@/features/settings/constants'
import { useSettings } from '@/features/settings/store'
import { useWorkspace } from '@/features/workspace/store'
import { useTranslate } from '@/lib/i18n'
import type { TextFormat } from '@/lib/ipc'
import { cn } from '@/lib/utils'
import { CheckIcon } from 'lucide-react'
import { chooseIndent, convertToIndent, focusDoc, goToLine, reopenAs, savedFormatOf, setFormat } from '../buffers'
import { ENCODINGS, PLAIN_TEXT, READ_ONLY_ENCODINGS } from '../constants'
import { LANGUAGE_NAMES, languageNameOf } from '../extensions'
import { useStatus } from '../status'
import type { StatusMenu } from '../status'
import { useEditor } from '../store'
import { EncodingItems } from './encoding-items'

const LINE_ENDINGS = { lf: 'LF', crlf: 'CRLF' } as const

type PartProps = { groupId: string; path: string }

const useMenu = (groupId: string, menu: StatusMenu) => {
  const isOpen = useStatus((state) => state.open?.groupId === groupId && state.open.menu === menu)
  const setOpen = useStatus((state) => state.setOpen)
  return { open: isOpen, onOpenChange: (open: boolean) => setOpen(open ? { groupId, menu } : null) }
}

const useIsReadOnly = (path: string) => {
  const isReopened = useEditor((state) => state.encodings[path] !== undefined)
  const isCut = useStatus((state) => (state.large[path]?.cutFrom ?? null) !== null)
  return isReopened || isCut
}

const StatusButton = ({ className, ...props }: ComponentProps<'button'>) => (
  <button
    type='button'
    className={cn(
      'h-full shrink-0 px-2 whitespace-nowrap outline-none hover:bg-accent hover:text-foreground focus-visible:bg-accent focus-visible:text-foreground data-[state=open]:bg-accent',
      className
    )}
    {...props}
  />
)

// The menu's own trigger would take the focus back; the text is where the user was.
const backToText = (path: string) => (event: Event) => {
  event.preventDefault()
  focusDoc(path)
}

const CursorPart = ({ groupId, path }: PartProps) => {
  const { t } = useLingui()
  const cursor = useStatus((state) => state.cursors[groupId])
  const menu = useMenu(groupId, 'cursor')

  const [target, setTarget] = useState('')

  const handleKeyDown = (event: KeyboardEvent) => {
    // The Enter that ends a composition belongs to the input method. WebKit marks it only by its key code.
    if (event.key !== 'Enter' || event.nativeEvent.isComposing || event.keyCode === 229) return
    // The text takes the focus below and would get this Enter as a new line.
    event.preventDefault()
    const [, line, column] = /^\s*(\d+)\s*(?:[:,.\s]\s*(\d+))?\s*$/.exec(target.normalize('NFKC')) ?? []
    if (line === undefined) return
    goToLine(path, groupId, Number(line), Number(column ?? 1))
    setTarget('')
    menu.onOpenChange(false)
  }

  if (!cursor) return null

  const { line, column, selected, count } = cursor
  const place = t`Line ${line}, column ${column}`
  return (
    <Popover {...menu}>
      <PopoverTrigger asChild>
        <StatusButton aria-label={t`${place}. Go to line`} className='tabular-nums'>
          <Trans>
            Ln {line}, Col {column}
          </Trans>
          {count > 1 ? ` (${plural(count, { one: '# cursor', other: '# cursors' })})` : null}
          {count === 1 && selected > 0 ? ` (${t`${selected} selected`})` : null}
        </StatusButton>
      </PopoverTrigger>
      <PopoverContent side='top' align='end' className='w-56 p-2' onCloseAutoFocus={backToText(path)}>
        <Input
          value={target}
          onChange={(event) => setTarget(event.target.value)}
          onKeyDown={handleKeyDown}
          aria-label={t`Go to line`}
          placeholder={t`Line, or line:column`}
        />
      </PopoverContent>
    </Popover>
  )
}

const AUTOMATIC = 'automatic'

const IndentPart = ({ groupId, path }: PartProps) => {
  const { t } = useLingui()
  const translate = useTranslate()
  const file = useStatus((state) => state.indents[path])
  const isReadOnly = useIsReadOnly(path)
  const chosen = useEditor((state) => state.indents[path])
  const menu = useMenu(groupId, 'indent')

  if (!file) return null

  const { indent, source } = file
  const { size } = indent
  const current = indent.style === 'tab' ? t`Tabs: ${size}` : t`Spaces: ${size}`
  const origin = {
    chosen: null,
    editorConfig: t`From .editorconfig: ${current}`,
    file: t`From the file: ${current}`,
    settings: t`From your settings: ${current}`
  }[source]
  const choose = (value: string) => chooseIndent(path, value === AUTOMATIC ? null : value)
  return (
    <DropdownMenu {...menu}>
      <DropdownMenuTrigger asChild>
        <StatusButton disabled={isReadOnly} aria-label={t`Indentation: ${current}`}>
          {current}
        </StatusButton>
      </DropdownMenuTrigger>
      <DropdownMenuContent side='top' align='end' className='w-64' onCloseAutoFocus={backToText(path)}>
        <DropdownMenuLabel>
          <Trans>Indent with</Trans>
        </DropdownMenuLabel>
        <DropdownMenuRadioGroup value={chosen ?? AUTOMATIC} onValueChange={choose}>
          <DropdownMenuRadioItem value={AUTOMATIC}>
            <div className='flex flex-col'>
              <Trans>Automatic</Trans>
              {origin === null ? null : <span className='text-xs text-muted-foreground'>{origin}</span>}
            </div>
          </DropdownMenuRadioItem>
          {EDITOR_INDENT_OPTIONS.map(({ id, label }) => (
            <DropdownMenuRadioItem key={id} value={id}>
              {translate(label)}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => convertToIndent(path)}>
          <Trans>Convert the lines of this file</Trans>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

const LineEndingPart = ({ groupId, path, format }: PartProps & { format: TextFormat }) => {
  const { t } = useLingui()
  const isReadOnly = useIsReadOnly(path)
  const menu = useMenu(groupId, 'lineEnding')

  const current = format.lineEnding === 'mixed' ? t`Mixed` : LINE_ENDINGS[format.lineEnding]
  const wasMixed = savedFormatOf(path)?.lineEnding === 'mixed'
  const choose = (value: string) => setFormat(path, { lineEnding: value as TextFormat['lineEnding'] })
  return (
    <DropdownMenu {...menu}>
      <DropdownMenuTrigger asChild>
        <StatusButton disabled={isReadOnly} aria-label={t`Line endings: ${current}`}>
          {current}
        </StatusButton>
      </DropdownMenuTrigger>
      <DropdownMenuContent side='top' align='end' className='w-64' onCloseAutoFocus={backToText(path)}>
        <DropdownMenuLabel>
          <Trans>Line endings</Trans>
        </DropdownMenuLabel>
        <DropdownMenuRadioGroup value={format.lineEnding} onValueChange={choose}>
          <DropdownMenuRadioItem value='lf'>
            <Trans>LF, as on macOS and Linux</Trans>
          </DropdownMenuRadioItem>
          <DropdownMenuRadioItem value='crlf'>
            <Trans>CRLF, as on Windows</Trans>
          </DropdownMenuRadioItem>
          {wasMixed || format.lineEnding === 'mixed' ? (
            <DropdownMenuRadioItem value='mixed'>
              <Trans>Mixed, each line as it is</Trans>
            </DropdownMenuRadioItem>
          ) : null}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

const EncodingPart = ({ groupId, path, format }: PartProps & { format: TextFormat }) => {
  const { t } = useLingui()
  const isDirty = useEditor((state) => state.dirty[path] === true)
  const isReadOnly = useIsReadOnly(path)
  const chosen = useEditor((state) => state.encodings[path])
  const menu = useMenu(groupId, 'encoding')

  const isRemote = isRemotePath(path)
  const saved = ENCODINGS.find((item) => item.id === format.encoding)?.label ?? ''
  const other = READ_ONLY_ENCODINGS.find((item) => item.id === chosen)?.label ?? chosen
  const current = other === undefined ? saved : t`${other}, read-only`
  // Another computer takes text only as UTF-8.
  const choices = ENCODINGS.filter((item) => !isRemote || item.id.startsWith('utf8'))
  const choose = (value: string) => setFormat(path, { encoding: value as TextFormat['encoding'] })
  return (
    <DropdownMenu {...menu}>
      <DropdownMenuTrigger asChild>
        <StatusButton aria-label={t`Encoding: ${current}`}>{current}</StatusButton>
      </DropdownMenuTrigger>
      <DropdownMenuContent side='top' align='end' className='w-64' onCloseAutoFocus={backToText(path)}>
        {isReadOnly ? null : (
          <>
            <DropdownMenuLabel>
              <Trans>Save as</Trans>
            </DropdownMenuLabel>
            <DropdownMenuRadioGroup value={format.encoding} onValueChange={choose}>
              {choices.map(({ id, label }) => (
                <DropdownMenuRadioItem key={id} value={id}>
                  {label}
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
            <DropdownMenuSeparator />
          </>
        )}
        {chosen === undefined ? null : (
          <>
            <DropdownMenuItem onSelect={() => reopenAs(path, null)}>
              <Trans>Reopen with its own encoding</Trans>
            </DropdownMenuItem>
            <DropdownMenuSeparator />
          </>
        )}
        <DropdownMenuSub>
          <DropdownMenuSubTrigger disabled={isDirty || isRemote}>
            <Trans>Reopen as…</Trans>
          </DropdownMenuSubTrigger>
          <DropdownMenuSubContent className='max-h-80 overflow-y-auto'>
            <EncodingItems path={path} />
          </DropdownMenuSubContent>
        </DropdownMenuSub>
        {isRemote || isDirty ? (
          <p className='px-2 pb-1.5 text-xs text-muted-foreground'>
            {isRemote ? (
              <Trans>Not available for files on another computer.</Trans>
            ) : (
              <Trans>Save this file first.</Trans>
            )}
          </p>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

const LanguagePart = ({ groupId, path }: PartProps) => {
  const { t } = useLingui()
  const isLarge = useStatus((state) => state.large[path] !== undefined)
  const chosen = useEditor((state) => state.languages[path])
  const setLanguage = useEditor((state) => state.setLanguage)
  const menu = useMenu(groupId, 'language')

  const current = (isLarge ? null : languageNameOf(path, chosen)) ?? t`Plain text`
  const choose = (language: string | null) => {
    setLanguage(path, language)
    menu.onOpenChange(false)
  }
  return (
    <Popover {...menu}>
      <PopoverTrigger asChild>
        <StatusButton disabled={isLarge} aria-label={t`Language: ${current}`}>
          {current}
        </StatusButton>
      </PopoverTrigger>
      <PopoverContent side='top' align='end' className='w-64 p-0' onCloseAutoFocus={backToText(path)}>
        <Command>
          <CommandInput placeholder={t`Search languages`} />
          <CommandList>
            <CommandEmpty>
              <Trans>No language found.</Trans>
            </CommandEmpty>
            <CommandGroup>
              <CommandItem onSelect={() => choose(null)}>
                <Trans>From the file name</Trans>
                {chosen === undefined ? <CheckIcon className='ml-auto' /> : null}
              </CommandItem>
              <CommandItem onSelect={() => choose(PLAIN_TEXT)}>
                <Trans>Plain text</Trans>
                {chosen === PLAIN_TEXT ? <CheckIcon className='ml-auto' /> : null}
              </CommandItem>
              {LANGUAGE_NAMES.map((name) => (
                <CommandItem key={name} value={name} onSelect={() => choose(name)}>
                  {name}
                  {chosen === name ? <CheckIcon className='ml-auto' /> : null}
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  )
}

const SuggestionsPart = ({ groupId, path }: PartProps) => {
  const { t } = useLingui()
  const keys = useCodeSuggestions((state) => state.keys)
  const health = useCodeSuggestions((state) => state.health)
  const provider = useSettings((state) => (isSetUp(state, keys) ? state.codeSuggestionProvider : null))
  const isOn = useSettings((state) => state.codeSuggestions)
  const isOffHere = useWorkspace(() => offProjectOf(path) !== null)
  const isLarge = useStatus((state) => state.large[path] !== undefined)
  const menu = useMenu(groupId, 'suggestions')

  if (provider === null) return null

  const offReason = (): OffReason | null => {
    if (!isOn) return 'everywhere'
    if (isOffHere) return 'project'
    return isLarge ? 'large' : null
  }

  const off = offReason()
  const state = barStateOf(health, off !== null)
  const label = {
    on: t`AI suggestions: on`,
    off: t`AI suggestions: off`,
    slow: t`AI suggestions: slow`,
    failed: t`AI suggestions: failed`
  }[state]
  return (
    <Popover {...menu}>
      <PopoverTrigger asChild>
        <StatusButton aria-label={label} title={label}>
          <BarIcon state={state} />
        </StatusButton>
      </PopoverTrigger>
      <PopoverContent side='top' align='end' className='w-72 p-3' onCloseAutoFocus={backToText(path)}>
        <BarDetails provider={provider} path={path} off={off} />
      </PopoverContent>
    </Popover>
  )
}

export const EditorStatusBar = ({ groupId, path }: PartProps) => {
  const { t } = useLingui()
  const format = useStatus((state) => state.formats[path])

  if (!format) return null

  // The Tab key brings a hidden one into sight by scrolling.
  const handleBlur = (event: FocusEvent<HTMLElement>) => {
    event.currentTarget.scrollTop = 0
  }

  return (
    <div
      role='toolbar'
      aria-label={t`About this file`}
      className='flex h-6 shrink-0 items-stretch overflow-hidden border-t bg-sidebar text-xs text-muted-foreground select-none'
    >
      <div className='flex min-w-0 grow justify-end'>
        <CursorPart groupId={groupId} path={path} />
        {/* What has no room wraps onto a second line, out of sight. The empty `before` lets the first one wrap too. */}
        <div
          onBlur={handleBlur}
          className="flex min-w-0 flex-wrap overflow-hidden *:h-6 before:h-6 before:content-['']"
        >
          <IndentPart groupId={groupId} path={path} />
          <LineEndingPart groupId={groupId} path={path} format={format} />
          <EncodingPart groupId={groupId} path={path} format={format} />
        </div>
      </div>
      <SuggestionsPart groupId={groupId} path={path} />
      <LanguagePart groupId={groupId} path={path} />
    </div>
  )
}
