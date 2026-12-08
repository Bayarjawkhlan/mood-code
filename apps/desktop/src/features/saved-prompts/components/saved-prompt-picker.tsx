import { Trans, useLingui } from '@lingui/react/macro'
import { useRef } from 'react'
import { useNavigate } from '@tanstack/react-router'
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from '@/components/ui/command'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { useSettings, useSettingsDialog } from '@/features/settings/store'
import { useWorkspace } from '@/features/workspace/store'
import { isIdeWindow } from '@/lib/window'
import { SAVED_PROMPT_KINDS } from '../constants'
import { savedPromptsFor } from '../library'
import { useSavedPrompts } from '../store'
import type { SavedPrompt } from '../types'
import { runSavedCommand, runSavedPrompt } from '../utils'

export const SavedPromptPicker = () => {
  const navigate = useNavigate()
  const { t } = useLingui()

  const kind = useSavedPrompts((state) => state.picker)
  const isOpen = useSavedPrompts((state) => state.isPickerOpen)
  const closePicker = useSavedPrompts((state) => state.closePicker)
  const prompts = useSettings((state) => state.savedPrompts)
  const projectKey = useWorkspace(
    (state) => state.threads.find((thread) => thread.id === state.viewingThreadId)?.projectId ?? state.activeProjectKey
  )

  const pendingRef = useRef<SavedPrompt | null>(null)
  const settingsRef = useRef(false)

  const handleSelect = (prompt: SavedPrompt) => {
    pendingRef.current = prompt
    closePicker()
  }

  const handleOpenSettings = () => {
    settingsRef.current = true
    closePicker()
  }

  // Radix returns focus to where the picker opened from right after this handler; the prompt runs there.
  const handleCloseAutoFocus = () => {
    const prompt = pendingRef.current
    pendingRef.current = null
    if (settingsRef.current) {
      settingsRef.current = false
      setTimeout(() => useSettingsDialog.getState().open('savedPrompts'), 0)
    }
    if (!prompt) return
    setTimeout(() => (prompt.kind === 'command' ? runSavedCommand(prompt) : runSavedPrompt(prompt, navigate)), 0)
  }

  const shown = savedPromptsFor(prompts, kind, projectKey)
  const Icon = (SAVED_PROMPT_KINDS.find((item) => item.id === kind) ?? SAVED_PROMPT_KINDS[0]).icon
  return (
    <Dialog open={isOpen} onOpenChange={(open) => (open ? null : closePicker())}>
      <DialogContent
        showCloseButton={false}
        onCloseAutoFocus={handleCloseAutoFocus}
        className='top-1/3 translate-y-0 overflow-hidden p-0 sm:max-w-xl'
      >
        <DialogHeader className='sr-only'>
          <DialogTitle>
            {kind === 'command' ? <Trans>Run saved command</Trans> : <Trans>Run saved prompt</Trans>}
          </DialogTitle>
          <DialogDescription>
            {kind === 'command' ? (
              <Trans>Runs in a new terminal tab of the project.</Trans>
            ) : (
              <Trans>Sends it to the thread in front, or starts a new thread.</Trans>
            )}
          </DialogDescription>
        </DialogHeader>
        <Command>
          <CommandInput placeholder={kind === 'command' ? t`Search saved commands…` : t`Search saved prompts…`} />
          <CommandList className='max-h-96'>
            <CommandEmpty>
              {shown.length === 0 ? (
                <span className='flex flex-col items-center gap-2'>
                  {kind === 'command' ? <Trans>No saved commands here.</Trans> : <Trans>No saved prompts here.</Trans>}
                  {isIdeWindow ? null : (
                    <button
                      type='button'
                      onClick={handleOpenSettings}
                      className='rounded text-xs text-muted-foreground underline underline-offset-2 focus-ring hover:text-foreground'
                    >
                      <Trans>Add one in Settings</Trans>
                    </button>
                  )}
                </span>
              ) : (
                <Trans>Nothing matches.</Trans>
              )}
            </CommandEmpty>
            {shown.length > 0 ? (
              <CommandGroup>
                {shown.map((prompt) => (
                  <CommandItem
                    key={prompt.id}
                    value={prompt.id}
                    keywords={[prompt.name, prompt.text]}
                    onSelect={() => handleSelect(prompt)}
                  >
                    <Icon className='text-muted-foreground' />
                    <span className='shrink-0'>{prompt.name}</span>
                    <span className='truncate text-xs text-muted-foreground'>{prompt.text.split('\n')[0]}</span>
                  </CommandItem>
                ))}
              </CommandGroup>
            ) : null}
          </CommandList>
        </Command>
      </DialogContent>
    </Dialog>
  )
}
