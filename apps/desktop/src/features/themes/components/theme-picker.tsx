import type { MessageDescriptor } from '@lingui/core'
import { msg } from '@lingui/core/macro'
import { Trans, useLingui } from '@lingui/react/macro'
import { useState } from 'react'
import type { ReactNode } from 'react'
import { RadioGroup as RadioGroupPrimitive } from 'radix-ui'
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
import { CheckIcon, CopyIcon, EllipsisIcon, PencilIcon, PlusIcon } from 'lucide-react'
import type { ThemeEditorTarget, UserTheme } from '../types'
import { deleteTheme, duplicateTheme, exportTheme } from '../utils'
import { AddThemeDialog } from './add-theme-dialog'
import { ThemeEditorDialog } from './theme-editor-dialog'

type ThemePickerProps = { id: string; describedBy: string }

type Card = { id: string; label: string; title: string; user: UserTheme | null; pluginName?: string }

export const ThemePicker = ({ id, describedBy }: ThemePickerProps) => {
  const { t } = useLingui()
  const translate = useTranslate()
  const theme = useSettings((state) => state.theme)
  const userThemes = useSettings((state) => state.userThemes)
  const pluginThemes = useSettings((state) => state.pluginThemes)
  const update = useSettings((state) => state.update)

  const [editor, setEditor] = useState<ThemeEditorTarget | null>(null)
  const [isAdding, setIsAdding] = useState(false)
  const [deleting, setDeleting] = useState<UserTheme | null>(null)

  const builtIn = (scheme: 'dark' | 'light'): Array<Card> =>
    THEMES.filter((item) => item.scheme === scheme).map((item) => ({
      id: item.id,
      label: 'short' in item ? item.short : item.label,
      title: item.label,
      user: null
    }))
  const groups: Array<{ key: string; label: MessageDescriptor; cards: Array<Card> }> = [
    { key: 'dark', label: msg`Dark`, cards: builtIn('dark') },
    { key: 'light', label: msg`Light`, cards: builtIn('light') },
    {
      key: 'custom',
      label: msg`Custom`,
      cards: userThemes.map((item) => ({ id: item.id, label: item.label, title: item.label, user: item }))
    },
    ...(pluginThemes.length > 0
      ? [
          {
            key: 'plugins',
            label: msg`From your plugins`,
            cards: pluginThemes.map((item) => ({
              id: item.id,
              label: item.label,
              title: item.label,
              user: null,
              pluginName: item.origin ?? ''
            }))
          }
        ]
      : [])
  ]

  const deletingLabel = deleting?.label ?? ''
  return (
    <div className='flex w-full flex-col'>
      <RadioGroup
        id={id}
        aria-label={t`Theme`}
        aria-describedby={describedBy}
        value={theme}
        onValueChange={(value) => update({ theme: value })}
        className='gap-8'
      >
        {groups.map((group) => {
          const count = group.cards.length
          return (
            <div key={group.key} role='group' aria-labelledby={`${id}-${group.key}`} className='flex flex-col gap-3'>
              <div className='flex items-center gap-3'>
                <span id={`${id}-${group.key}`} className='label'>
                  {translate(group.label)} · {count}
                </span>
                <span aria-hidden className='h-px flex-1 bg-line' />
              </div>
              <div className='grid grid-cols-[repeat(auto-fill,minmax(8.5rem,1fr))] gap-2.5'>
                {group.cards.map((card) => {
                  const label = card.title
                  return (
                    <div key={card.id} className='group/card relative'>
                      <RadioGroupPrimitive.Item
                        value={card.id}
                        title={card.user?.origin ?? card.title}
                        className='group flex w-full flex-col items-stretch overflow-hidden rounded-sm border border-line text-left outline-none hover:border-line2 focus-visible:ring-2 focus-visible:ring-ring aria-checked:border-foreground'
                      >
                        {/* The preview takes the theme's own variables, whatever theme the app shows. */}
                        <span data-theme={card.id} aria-hidden className='flex h-[86px] w-full'>
                          <span className='flex w-[40%] flex-col gap-2 border-r border-line bg-rail p-2.5'>
                            {[0, 1, 2].map((row) => (
                              <span key={row} className='flex items-center gap-1.5'>
                                <span
                                  className={
                                    row === 0
                                      ? 'size-1.5 rounded-full border border-signal'
                                      : row === 1
                                        ? 'size-1.5 rounded-full bg-foreground'
                                        : 'size-1.5 rounded-full border border-foreground'
                                  }
                                />
                                <span className='h-0.5 flex-1 bg-muted-foreground' />
                              </span>
                            ))}
                          </span>
                          <span className='flex flex-1 flex-col gap-1.5 bg-background p-2.5'>
                            <span className='h-0.5 w-4/5 bg-foreground' />
                            <span className='h-0.5 w-3/5 bg-muted-foreground' />
                            <span className='h-0.5 w-2/3 bg-muted-foreground' />
                            <span className='mt-auto flex items-center gap-1.5 border-t border-line pt-1.5'>
                              <span className='size-1 rounded-full bg-signal' />
                              <span className='h-0.5 w-1/3 bg-muted-foreground' />
                            </span>
                          </span>
                        </span>
                        <span className='flex h-7 items-center justify-between gap-1.5 border-t border-line bg-background px-2 text-[12.5px] text-fg2 group-aria-checked:text-foreground'>
                          <span className='truncate'>{card.label}</span>
                          <CheckIcon aria-hidden className='hidden size-3.5 shrink-0 group-aria-checked:block' />
                        </span>
                        {card.pluginName === undefined ? null : (
                          <span className='truncate bg-background px-2 pb-1.5 text-[11.5px] text-muted-foreground'>
                            {card.pluginName}
                          </span>
                        )}
                      </RadioGroupPrimitive.Item>
                      <div className='absolute top-1.5 right-1.5 opacity-0 transition-opacity group-focus-within/card:opacity-100 group-hover/card:opacity-100 has-aria-expanded:opacity-100'>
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
                                variant='secondary'
                                size='icon-xs'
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
                {group.key === 'custom' ? (
                  <>
                    <AddCard
                      icon={<PlusIcon />}
                      title={t`Add theme`}
                      description={t`Open VSX, file or link`}
                      onClick={() => setIsAdding(true)}
                    />
                    <AddCard
                      icon={<PencilIcon />}
                      title={t`Create theme`}
                      description={t`Every token, live`}
                      onClick={() => setEditor({ mode: 'create', base: theme })}
                    />
                  </>
                ) : null}
              </div>
            </div>
          )
        })}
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
              variant='destructive'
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
        <Button variant='secondary' size='icon-xs' aria-label={t`${label} actions`}>
          <EllipsisIcon />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align='end' className='w-44'>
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
        <DropdownMenuItem variant='destructive' onSelect={onDelete}>
          <Trans>Delete</Trans>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

type AddCardProps = { icon: ReactNode; title: string; description: string; onClick: () => void }

const AddCard = ({ icon, title, description, onClick }: AddCardProps) => (
  <button
    type='button'
    onClick={onClick}
    className='flex h-[115px] flex-col items-center justify-center gap-1 rounded-sm border border-dashed border-line2 text-fg2 focus-ring hover:border-foreground/40 hover:text-foreground [&>svg]:size-3.5'
  >
    {icon}
    <span className='pt-1 text-[13px]'>{title}</span>
    <span className='text-[11.5px] text-muted-foreground'>{description}</span>
  </button>
)
