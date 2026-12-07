import { msg } from '@lingui/core/macro'
import { Trans, useLingui } from '@lingui/react/macro'
import { CopyIcon, EllipsisIcon, PaintbrushIcon, PlusIcon } from 'lucide-react'
import { RadioGroup as RadioGroupPrimitive } from 'radix-ui'
import { useState } from 'react'

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle
} from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { RadioGroup } from '@/components/ui/radio-group'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { THEMES } from '@/features/settings/constants'
import { useSettings } from '@/features/settings/store'
import { copyToClipboard } from '@/features/sidebar/utils'
import { useTranslate } from '@/lib/i18n'

import type { ThemeEditorTarget, UserTheme } from '../types'
import { deleteTheme, duplicateTheme, exportTheme } from '../utils'
import { AddThemeDialog } from './add-theme-dialog'
import { ThemeEditorDialog } from './theme-editor-dialog'

type ThemePickerProps = { id: string; describedBy: string }

type Card = { id: string; label: string; user: UserTheme | null }

export const ThemePicker = ({ id, describedBy }: ThemePickerProps) => {
  const { t } = useLingui()
  const translate = useTranslate()
  const theme = useSettings((state) => state.theme)
  const userThemes = useSettings((state) => state.userThemes)
  const update = useSettings((state) => state.update)

  const [editor, setEditor] = useState<ThemeEditorTarget | null>(null)
  const [isAdding, setIsAdding] = useState(false)
  const [deleting, setDeleting] = useState<UserTheme | null>(null)

  const builtIn = (scheme: 'dark' | 'light'): Array<Card> =>
    THEMES.filter((item) => item.scheme === scheme).map((item) => ({ id: item.id, label: item.label, user: null }))
  const groups = [
    { key: 'dark', label: msg`Dark`, cards: builtIn('dark') },
    { key: 'light', label: msg`Light`, cards: builtIn('light') },
    {
      key: 'custom',
      label: msg`Custom`,
      cards: userThemes.map((item) => ({ id: item.id, label: item.label, user: item }))
    }
  ].filter((group) => group.cards.length > 0)

  const deletingLabel = deleting?.label ?? ''
  return (
    <div className="flex w-full flex-col gap-3">
      <div className="flex items-center justify-end gap-2">
        <Button variant="outline" size="sm" onClick={() => setEditor({ mode: 'create', base: theme })}>
          <PaintbrushIcon /> <Trans>Create theme</Trans>
        </Button>
        <Button variant="outline" size="sm" onClick={() => setIsAdding(true)}>
          <PlusIcon /> <Trans>Add theme</Trans>
        </Button>
      </div>
      <RadioGroup
        id={id}
        aria-label={t`Theme`}
        aria-describedby={describedBy}
        value={theme}
        onValueChange={(value) => update({ theme: value })}
        className="gap-4"
      >
        {groups.map((group) => (
          <div key={group.key} role="group" aria-labelledby={`${id}-${group.key}`} className="flex flex-col gap-2">
            <span id={`${id}-${group.key}`} className="text-xs font-medium text-muted-foreground">
              {translate(group.label)}
            </span>
            <div className="grid grid-cols-[repeat(auto-fill,minmax(7.5rem,1fr))] gap-2">
              {group.cards.map((card) => {
                const { label } = card
                return (
                  <div key={card.id} className="group/card relative">
                    <RadioGroupPrimitive.Item
                      value={card.id}
                      title={card.user?.origin ?? undefined}
                      className="group flex w-full flex-col items-stretch gap-1.5 rounded-lg p-1 focus-ring"
                    >
                      <span className="w-full overflow-hidden rounded-md ring-1 ring-border group-hover:ring-foreground/30 group-aria-checked:ring-2 group-aria-checked:ring-ring">
                        {/* The preview takes the theme's own variables, whatever theme the app shows. */}
                        <span data-theme={card.id} aria-hidden className="flex h-14 w-full">
                          <span className="w-1/3 bg-sidebar" />
                          <span className="flex flex-1 flex-col bg-background">
                            <span className="h-2.5 bg-titlebar" />
                            <span className="flex flex-1 flex-col justify-center gap-1.5 px-2">
                              <span className="h-1 w-4/5 rounded-full bg-(--code-keyword)" />
                              <span className="h-1 w-1/2 rounded-full bg-(--code-selection)" />
                              <span className="h-1 w-2/3 rounded-full bg-(--code-function)" />
                            </span>
                          </span>
                        </span>
                      </span>
                      <span className="truncate px-1 text-center text-xs leading-4 text-muted-foreground group-aria-checked:text-foreground">
                        {card.label}
                      </span>
                    </RadioGroupPrimitive.Item>
                    <div className="absolute top-2 right-2 opacity-0 transition-opacity group-focus-within/card:opacity-100 group-hover/card:opacity-100 has-aria-expanded:opacity-100">
                      {card.user ? (
                        <UserThemeMenu
                          theme={card.user}
                          onEdit={() => setEditor({ mode: 'edit', id: card.id })}
                          onDelete={() => setDeleting(card.user)}
                        />
                      ) : (
                        <Tooltip>
                          <TooltipTrigger asChild>
                            <Button
                              variant="secondary"
                              size="icon-xs"
                              aria-label={t`Customise ${label}`}
                              onClick={() => setEditor({ mode: 'create', base: card.id })}
                            >
                              <CopyIcon />
                            </Button>
                          </TooltipTrigger>
                          <TooltipContent>
                            <Trans>Customise a copy</Trans>
                          </TooltipContent>
                        </Tooltip>
                      )}
                    </div>
                  </div>
                )
              })}
            </div>
          </div>
        ))}
      </RadioGroup>
      <ThemeEditorDialog target={editor} onClose={() => setEditor(null)} />
      <AddThemeDialog open={isAdding} onOpenChange={setIsAdding} />
      <AlertDialog open={deleting !== null} onOpenChange={(open) => (open ? null : setDeleting(null))}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              <Trans>Delete {deletingLabel}?</Trans>
            </AlertDialogTitle>
            <AlertDialogDescription>
              <Trans>The theme is removed from Mood Code. If it is in use, the app switches back to Theme.</Trans>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>
              <Trans>Cancel</Trans>
            </AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={() => {
                if (deleting) deleteTheme(deleting.id)
                setDeleting(null)
              }}
            >
              <Trans>Delete</Trans>
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}

type UserThemeMenuProps = { theme: UserTheme; onEdit: () => void; onDelete: () => void }

const UserThemeMenu = ({ theme, onEdit, onDelete }: UserThemeMenuProps) => {
  const { t } = useLingui()
  const { label } = theme
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="secondary" size="icon-xs" aria-label={t`${label} actions`}>
          <EllipsisIcon />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-44">
        <DropdownMenuItem onSelect={onEdit}>
          <Trans>Edit</Trans>
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => duplicateTheme(theme.id)}>
          <Trans>Duplicate</Trans>
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => void copyToClipboard(exportTheme(theme), t`Theme JSON`)}>
          <Trans>Copy theme JSON</Trans>
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem variant="destructive" onSelect={onDelete}>
          <Trans>Delete</Trans>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
