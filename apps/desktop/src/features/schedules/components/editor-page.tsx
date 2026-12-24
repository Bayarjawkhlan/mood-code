import { Trans, useLingui } from '@lingui/react/macro'
import { useEffect, useState } from 'react'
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
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { AccessPicker } from '@/features/composer/components/access-picker'
import { ModelPicker } from '@/features/models/components/model-picker'
import { PageHeader } from '@/features/shell/components/page-header'
import { ipc } from '@/lib/ipc'
import { ArrowLeftIcon, ChevronDownIcon, LayoutTemplateIcon, PlayIcon } from 'lucide-react'
import { whenLabel } from '../labels'
import { isSameScope } from '../rule-scope'
import { useSchedules } from '../store'
import type { ScheduleEditor } from '../store'
import { draftProblem, fillRepos, isEditorDirty, saveEditor, testEditor, useCronError } from '../utils'
import { EditorField, EditorRow, EditorSection } from './editor-layout'
import { EditorSide } from './editor-side'
import { InstructionsField } from './instructions-field'
import { OptionSelect } from './option-select'
import { RulesList } from './rules-list'
import { RunOptions } from './run-options'
import { TriggerCards } from './trigger-cards'
import { WhereFields } from './where-fields'

type EditorPageProps = { editor: ScheduleEditor }

export const EditorPage = ({ editor }: EditorPageProps) => {
  const { t } = useLingui()
  const schedules = useSchedules((state) => state.schedules)
  const openEditor = useSchedules((state) => state.openEditor)
  const openGallery = useSchedules((state) => state.openGallery)
  const showRun = useSchedules((state) => state.showRun)
  const changeDraft = useSchedules((state) => state.changeDraft)

  const [leaving, setLeaving] = useState<{ to: () => void } | null>(null)
  const [isBusy, setIsBusy] = useState(false)
  const [repos, setRepos] = useState<Array<string>>([])

  const { draft, isNew, scheduleId, testRunId } = editor
  const { folder } = draft
  const cronError = useCronError(draft.triggers)

  useEffect(() => {
    let cancelled = false
    const found = folder === null ? Promise.resolve([]) : ipc.prRepos(folder)
    void found
      .catch(() => [])
      .then((next) => {
        if (cancelled) return
        setRepos(next)
        fillRepos(next)
      })
    return () => {
      cancelled = true
    }
  }, [folder])

  const leave = (to: () => void) => {
    if (isEditorDirty(editor)) setLeaving({ to })
    else to()
  }

  const handleSave = async () => {
    setIsBusy(true)
    await saveEditor()
    setIsBusy(false)
  }

  const handleTest = async (triggerId: string | null) => {
    setIsBusy(true)
    await testEditor(triggerId)
    setIsBusy(false)
  }

  const problem = draftProblem(draft, scheduleId) ?? cronError
  const canTest = !isBusy && draft.name.trim() !== '' && draft.instructions.trim() !== ''
  const events = draft.triggers.filter(({ when }) => when.type === 'github' && when.repos.length > 0)
  const testButton = (
    <Button
      type='button'
      size='sm'
      variant='outline'
      disabled={!canTest}
      onClick={events.length === 0 ? () => void handleTest(null) : undefined}
    >
      <PlayIcon data-icon='inline-start' />
      <Trans>Test run</Trans>
      {events.length === 0 ? null : <ChevronDownIcon data-icon='inline-end' />}
    </Button>
  )
  return (
    <div className='flex h-full min-w-0 flex-col bg-background'>
      <PageHeader>
        <button
          type='button'
          aria-label={t`Back to the automations`}
          onClick={() => leave(() => openEditor(null))}
          className='icon-action'
        >
          <ArrowLeftIcon />
        </button>
        <h1 className='min-w-0 flex-1 truncate text-lg leading-6 font-semibold text-foreground'>
          {isNew ? <Trans>New automation</Trans> : <Trans>Edit automation</Trans>}
        </h1>
        {isNew ? (
          <Button type='button' size='sm' variant='ghost' onClick={() => leave(() => openGallery(true))}>
            <LayoutTemplateIcon data-icon='inline-start' />
            <Trans>Templates</Trans>
          </Button>
        ) : null}
        {events.length === 0 ? (
          testButton
        ) : (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>{testButton}</DropdownMenuTrigger>
            <DropdownMenuContent align='end' className='min-w-64'>
              {events.map(({ id, when }) => {
                const event = whenLabel(when, schedules)
                return (
                  <DropdownMenuItem key={id} onSelect={() => void handleTest(id)}>
                    <Trans>With the newest: {event}</Trans>
                  </DropdownMenuItem>
                )
              })}
              <DropdownMenuItem onSelect={() => void handleTest(null)}>
                <Trans>Without an event</Trans>
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        )}
        <Button
          type='button'
          size='sm'
          disabled={isBusy || problem !== null}
          title={problem ?? undefined}
          onClick={() => void handleSave()}
        >
          <Trans>Save</Trans>
        </Button>
      </PageHeader>
      <div className='flex min-h-0 flex-1'>
        <div className='min-w-0 flex-1 overflow-y-auto'>
          <div className='mx-auto flex max-w-[44rem] flex-col gap-9 px-7 py-7'>
            <EditorSection title={t`What it does`}>
              <EditorField label={t`Name`} htmlFor='schedule-name'>
                <Input
                  id='schedule-name'
                  autoFocus={isNew}
                  value={draft.name}
                  placeholder={t`Morning inbox summary`}
                  onChange={(event) => changeDraft({ name: event.target.value })}
                />
              </EditorField>
              <EditorField label={t`Description`} htmlFor='schedule-description'>
                <Input
                  id='schedule-description'
                  value={draft.description}
                  placeholder={t`What this automation is for`}
                  onChange={(event) => changeDraft({ description: event.target.value })}
                />
              </EditorField>
              <InstructionsField
                value={draft.instructions}
                triggers={draft.triggers}
                onChange={(instructions) => changeDraft({ instructions })}
              />
            </EditorSection>
            <EditorSection title={t`When`}>
              <TriggerCards
                scheduleId={scheduleId}
                triggers={draft.triggers}
                repos={repos}
                onChange={(triggers) => changeDraft({ triggers })}
              />
            </EditorSection>
            <EditorSection title={t`Where`}>
              <WhereFields draft={draft} onChange={changeDraft} />
            </EditorSection>
            <EditorSection title={t`Agent`}>
              <EditorField label={t`Agent, model and access`}>
                <div className='flex flex-wrap items-center gap-1 rounded-[3px] border border-line px-1 py-0.5'>
                  <ModelPicker
                    value={draft.choice}
                    onChange={(next) => changeDraft({ choice: { ...next, access: draft.choice.access } })}
                  />
                  <AccessPicker
                    value={draft.choice.access}
                    onChange={(access) => changeDraft({ choice: { ...draft.choice, access } })}
                  />
                </div>
              </EditorField>
              <div className='flex flex-col'>
                <EditorRow
                  label={t`If it asks`}
                  hint={<Trans>When the agent needs a permission or an answer and you are away.</Trans>}
                >
                  <OptionSelect
                    label={t`If it asks`}
                    value={draft.ifAsked}
                    options={[
                      { value: 'refuse', label: t`Refuse after 10 minutes` },
                      { value: 'wait', label: t`Wait for me` }
                    ]}
                    onChange={(ifAsked) => changeDraft({ ifAsked })}
                    className='w-fit min-w-56'
                  />
                </EditorRow>
                <RulesList scheduleId={scheduleId} isCleared={!isSameScope(draft, editor.saved)} />
              </div>
            </EditorSection>
            <EditorSection title={t`Before and after`}>
              <RunOptions draft={draft} onChange={changeDraft} />
            </EditorSection>
          </div>
        </div>
        <EditorSide
          draft={draft}
          scheduleId={scheduleId}
          testRunId={testRunId}
          problem={problem}
          onOpenRun={(id, runId) => leave(() => showRun(id, runId))}
        />
      </div>
      <AlertDialog open={leaving !== null} onOpenChange={(open) => (open ? null : setLeaving(null))}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              <Trans>Leave without saving?</Trans>
            </AlertDialogTitle>
            <AlertDialogDescription>
              <Trans>What you changed here is lost.</Trans>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>
              <Trans>Keep editing</Trans>
            </AlertDialogCancel>
            <AlertDialogAction variant='destructive' onClick={() => leaving?.to()}>
              <Trans>Leave</Trans>
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
