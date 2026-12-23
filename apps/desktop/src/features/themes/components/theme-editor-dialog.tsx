import { Trans, useLingui } from '@lingui/react/macro'
import { useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { THEMES } from '@/features/settings/constants'
import { useSettings } from '@/features/settings/store'
import { useTranslate } from '@/lib/i18n'
import { TOKEN_GROUPS, isHex, normalizeHex } from '@/lib/theme-map'
import type { Scheme } from '@/lib/theme-map'
import { sliceWhole } from '@/lib/utils'
import { MoonIcon, SunIcon } from 'lucide-react'
import { DRAFT_STYLE_ID, DRAFT_THEME_ID, MAX_THEME_LABEL, TOKEN_GROUP_LABELS } from '../constants'
import type { ThemeEditorTarget } from '../types'
import { customThemes, saveTheme, themeCss, themeLabel, themeScheme, tokensOf, writeStyle } from '../utils'
import { ThemePreview } from './theme-preview'

type ThemeEditorDialogProps = { target: ThemeEditorTarget | null; onClose: () => void }

export const ThemeEditorDialog = ({ target, onClose }: ThemeEditorDialogProps) => (
  <Dialog open={target !== null} onOpenChange={(open) => (open ? null : onClose())}>
    <DialogContent className='flex h-[min(46rem,90vh)] flex-col gap-4 sm:max-w-5xl'>
      {target ? <ThemeEditor target={target} onClose={onClose} /> : null}
    </DialogContent>
  </Dialog>
)

const PREFIXES = ['--code-', '--git-', '--ansi-', '--'] as const

const tokenLabel = (name: string) => {
  const prefix = PREFIXES.find((item) => name.startsWith(item)) ?? '--'
  const words = name.slice(prefix.length).replaceAll('-', ' ')
  return words.charAt(0).toUpperCase() + words.slice(1)
}

type Draft = { label: string; scheme: Scheme; tokens: Record<string, string> }

const draftFrom = (target: ThemeEditorTarget): Draft => {
  const themes = customThemes(useSettings.getState())
  if (target.mode === 'edit') {
    const theme = themes.find((item) => item.id === target.id)
    return {
      label: theme?.label ?? 'Untitled theme',
      scheme: theme?.scheme ?? 'dark',
      tokens: { ...tokensOf(target.id), ...theme?.tokens }
    }
  }
  return {
    label: sliceWhole(`${themeLabel(target.base, themes)} custom`, MAX_THEME_LABEL),
    scheme: themeScheme(target.base, themes),
    tokens: tokensOf(target.base)
  }
}

const ThemeEditor = ({ target, onClose }: { target: ThemeEditorTarget; onClose: () => void }) => {
  const { t } = useLingui()
  const translate = useTranslate()
  const userThemes = useSettings((state) => state.userThemes)
  const pluginThemes = useSettings((state) => state.pluginThemes)
  const themes = customThemes({ userThemes, pluginThemes })

  const [base, setBase] = useState(target.mode === 'create' ? target.base : null)
  const [draft, setDraft] = useState(() => draftFrom(target))
  const [texts, setTexts] = useState<Record<string, string>>({})

  useEffect(() => {
    writeStyle(DRAFT_STYLE_ID, themeCss(DRAFT_THEME_ID, draft.scheme, draft.tokens))
  }, [draft.scheme, draft.tokens])

  useEffect(() => () => document.getElementById(DRAFT_STYLE_ID)?.remove(), [])

  const handleBase = (id: string) => {
    setBase(id)
    setTexts({})
    setDraft((current) => ({ ...draftFrom({ mode: 'create', base: id }), label: current.label }))
  }

  const handleColor = (name: string, color: string) => {
    const current = draft.tokens[name] ?? ''
    const value = `${color}${current.length === 9 ? current.slice(7) : ''}`
    setTexts((previous) => ({ ...previous, [name]: value }))
    setDraft((previous) => ({ ...previous, tokens: { ...previous.tokens, [name]: value } }))
  }

  const handleText = (name: string, text: string) => {
    setTexts((previous) => ({ ...previous, [name]: text }))
    const value = text.trim().startsWith('#') ? text.trim() : `#${text.trim()}`
    if (isHex(value))
      setDraft((previous) => ({ ...previous, tokens: { ...previous.tokens, [name]: normalizeHex(value) } }))
  }

  const handleSave = () => {
    const existing = target.mode === 'edit' ? themes.find((theme) => theme.id === target.id) : undefined
    const basis = base ? themeLabel(base, themes) : ''
    const origin = base ? t`Based on ${basis}` : (existing?.origin ?? null)
    // An edited import keeps its origin but leaves its collection, so reinstalling the extension cannot undo the edit.
    saveTheme(
      {
        label: draft.label.trim() || 'Untitled theme',
        scheme: draft.scheme,
        tokens: draft.tokens,
        origin,
        collection: null
      },
      target.mode === 'edit' ? target.id : null
    )
    onClose()
  }

  return (
    <>
      <DialogHeader>
        <DialogTitle>{target.mode === 'edit' ? <Trans>Edit theme</Trans> : <Trans>Create theme</Trans>}</DialogTitle>
        <DialogDescription>
          <Trans>
            Every colour of the app, the editor, the git status and the terminal. The preview follows each change.
          </Trans>
        </DialogDescription>
      </DialogHeader>
      <div className='grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)_24rem] gap-4'>
        <div className='flex min-h-0 flex-col gap-4 overflow-y-auto pr-1'>
          <div className='grid grid-cols-[minmax(0,1fr)_auto] gap-3'>
            <label className='flex flex-col gap-1.5 text-xs text-muted-foreground'>
              <Trans>Name</Trans>
              <Input
                value={draft.label}
                maxLength={MAX_THEME_LABEL}
                onChange={(event) => setDraft((previous) => ({ ...previous, label: event.target.value }))}
                className='md:text-[13px]'
              />
            </label>
            <div className='flex flex-col gap-1.5 text-xs text-muted-foreground'>
              <Trans>Scheme</Trans>
              <ToggleGroup
                type='single'
                variant='outline'
                size='sm'
                value={draft.scheme}
                onValueChange={(value) => {
                  if (value === 'dark' || value === 'light') setDraft((previous) => ({ ...previous, scheme: value }))
                }}
                aria-label={t`Scheme`}
              >
                <ToggleGroupItem value='dark' className='gap-1 px-2.5 text-[13px]'>
                  <MoonIcon /> <Trans>Dark</Trans>
                </ToggleGroupItem>
                <ToggleGroupItem value='light' className='gap-1 px-2.5 text-[13px]'>
                  <SunIcon /> <Trans>Light</Trans>
                </ToggleGroupItem>
              </ToggleGroup>
            </div>
          </div>
          {base !== null ? (
            <div className='flex flex-col gap-1.5 text-xs text-muted-foreground'>
              <Trans>Start from</Trans>
              <Select value={base} onValueChange={handleBase}>
                <SelectTrigger className='w-full text-[13px]' aria-label={t`Start from`}>
                  <SelectValue>{themeLabel(base, themes)}</SelectValue>
                </SelectTrigger>
                <SelectContent position='popper' className='max-h-80'>
                  <SelectGroup>
                    <SelectLabel>
                      <Trans>Built in</Trans>
                    </SelectLabel>
                    {THEMES.map((theme) => (
                      <SelectItem key={theme.id} value={theme.id} className='text-[13px]'>
                        {theme.label}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                  {themes.length > 0 ? (
                    <SelectGroup>
                      <SelectLabel>
                        <Trans>Custom</Trans>
                      </SelectLabel>
                      {themes.map((theme) => (
                        <SelectItem key={theme.id} value={theme.id} className='text-[13px]'>
                          {theme.label}
                        </SelectItem>
                      ))}
                    </SelectGroup>
                  ) : null}
                </SelectContent>
              </Select>
            </div>
          ) : null}
          {TOKEN_GROUPS.map((group, index) => {
            const heading = TOKEN_GROUP_LABELS[index]
            return (
              <section key={heading?.id ?? index} className='flex flex-col gap-2'>
                <h3 className='text-xs font-medium text-foreground'>{heading ? translate(heading) : null}</h3>
                <div className='grid grid-cols-2 gap-x-4 gap-y-1.5'>
                  {group.map((name) => {
                    const value = draft.tokens[name] ?? '#000000'
                    const label = tokenLabel(name)
                    return (
                      <div key={name} className='flex min-w-0 items-center gap-2'>
                        <input
                          type='color'
                          aria-label={t`${label} colour`}
                          value={value.slice(0, 7)}
                          onChange={(event) => handleColor(name, event.target.value)}
                          className='size-6 shrink-0 cursor-pointer rounded border border-border bg-transparent p-0 focus-ring [&::-webkit-color-swatch]:rounded-[3px] [&::-webkit-color-swatch]:border-none [&::-webkit-color-swatch-wrapper]:p-0.5'
                        />
                        <span title={name} className='min-w-0 flex-1 truncate text-xs text-muted-foreground'>
                          {label}
                        </span>
                        <Input
                          aria-label={t`${label} hex`}
                          value={texts[name] ?? value}
                          onChange={(event) => handleText(name, event.target.value)}
                          onBlur={() => setTexts(({ [name]: _dropped, ...rest }) => rest)}
                          spellCheck={false}
                          className='h-7 w-24 shrink-0 px-1.5 font-mono text-xs md:text-xs'
                        />
                      </div>
                    )
                  })}
                </div>
              </section>
            )
          })}
        </div>
        <ThemePreview themeId={DRAFT_THEME_ID} className='h-full' />
      </div>
      <DialogFooter>
        <Button variant='ghost' onClick={onClose}>
          <Trans>Cancel</Trans>
        </Button>
        <Button onClick={handleSave}>
          {target.mode === 'edit' ? <Trans>Save theme</Trans> : <Trans>Create theme</Trans>}
        </Button>
      </DialogFooter>
    </>
  )
}
