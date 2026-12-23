import { plural } from '@lingui/core/macro'
import { Trans, useLingui } from '@lingui/react/macro'
import { useState } from 'react'
import type { KeyboardEvent } from 'react'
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
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import { AccessPicker } from '@/features/composer/components/access-picker'
import { ModelPicker } from '@/features/models/components/model-picker'
import { useWorkspace } from '@/features/workspace/store'
import { localProjects } from '@/features/workspace/utils'
import { formatClock, useDateFormat } from '@/lib/dates'
import { useTranslate } from '@/lib/i18n'
import type { Bot, LookAround } from '@/lib/ipc'
import { BOT_NOTIFY, FOCUS_MAX_CHARS, LOOK_EVERY_HOURS, NAME_MAX_CHARS } from '../constants'
import { faceOf } from '../faces'
import { changeBot } from '../setup'
import { useBots } from '../store'
import { deleteBot } from '../utils'
import { BotField, BotProjects } from './bot-fields'
import { FacePicker } from './face-picker'

const HOURS = Array.from({ length: 25 }, (_, hour) => hour)

export const BotSettings = ({ bot }: { bot: Bot }) => {
  const { t } = useLingui()
  const translate = useTranslate()
  useDateFormat()

  const projects = useWorkspace((state) => state.projects)
  const setDialog = useBots((state) => state.setDialog)

  const [isConfirmingDelete, setIsConfirmingDelete] = useState(false)

  const save = (patch: Parameters<typeof changeBot>[1]) => changeBot(bot.id, patch)

  const saveLook = (patch: Partial<LookAround>) => save({ lookAround: { ...bot.lookAround, ...patch } })

  const handleProjects = (ids: Array<string>) =>
    void save({
      projects: localProjects(projects)
        .filter((project) => ids.includes(project.id))
        .map((project) => ({ id: project.id, name: project.name, path: project.path }))
    })

  const handleDelete = async () => {
    setIsConfirmingDelete(false)
    await deleteBot(bot)
  }

  const { name, handle, lookAround } = bot
  return (
    <div className='h-full overflow-y-auto'>
      <div className='@container mx-auto flex w-full max-w-3xl flex-col px-6 py-6'>
        <h1 className='pb-4 text-lg font-medium'>
          <Trans>Settings</Trans>
        </h1>
        <div className='flex items-start gap-4 border-t border-line py-4'>
          <FacePicker value={faceOf(bot)} onChange={(face) => void save({ face })} />
          <div className='flex min-w-0 flex-1 flex-col gap-1.5'>
            <label htmlFor='bot-name' className='text-[13px] text-fg2'>
              <Trans>Name</Trans>
            </label>
            <SavedText
              id='bot-name'
              value={name}
              maxLength={NAME_MAX_CHARS}
              isRequired
              className='h-8 max-w-72 md:text-[13px]'
              onSave={(next) => save({ name: next })}
            />
            <p className='text-[12px] text-muted-foreground'>
              <Trans>People mention it as @{handle}. A new name gives it a new handle.</Trans>
            </p>
          </div>
        </div>
        <BotField
          label={t`Agent`}
          hint={<Trans>Another agent starts a new chat; the old one is kept as archived.</Trans>}
        >
          <div className='flex w-fit max-w-full items-center rounded-[3px] border border-line px-1 py-0.5'>
            <ModelPicker
              value={{
                instanceId: bot.instanceId,
                model: bot.model,
                effort: null,
                fast: false,
                ultracode: false,
                access: 'auto'
              }}
              onChange={({ instanceId, model }) => void save({ instanceId, model })}
            />
          </div>
        </BotField>
        <BotField
          label={t`Projects`}
          hint={<Trans>Workers change code only in these, each in its own worktree.</Trans>}
        >
          <BotProjects ids={bot.projects.map((project) => project.id)} onChange={handleProjects} />
        </BotField>
        <BotField label={t`Your access`} hint={<Trans>When you ask in chat.</Trans>}>
          <div className='w-fit rounded-[3px] border border-line'>
            <AccessPicker value={bot.accessOwner} onChange={(accessOwner) => void save({ accessOwner })} />
          </div>
        </BotField>
        <BotField
          label={t`Others’ access`}
          hint={<Trans>The most anyone else gets once others can ask. Supervised asks you before commands.</Trans>}
        >
          <div className='w-fit rounded-[3px] border border-line'>
            <AccessPicker value={bot.accessOthersMax} onChange={(accessOthersMax) => void save({ accessOthersMax })} />
          </div>
        </BotField>
        <BotField
          label={t`Look around`}
          hint={<Trans>Now and then the bot checks on its own what is worth telling you. It only reads.</Trans>}
        >
          <div className='flex h-8 items-center'>
            <Switch
              checked={lookAround.enabled}
              onCheckedChange={(enabled) => void saveLook({ enabled })}
              aria-label={t`Look around`}
            />
          </div>
          {lookAround.enabled ? (
            <div className='flex flex-col gap-3 pb-1'>
              <div className='flex flex-col gap-1.5'>
                <label htmlFor='bot-focus' className='text-[12.5px] text-fg2'>
                  <Trans>What to look for</Trans>
                </label>
                <SavedText
                  id='bot-focus'
                  isLong
                  value={lookAround.focus}
                  maxLength={FOCUS_MAX_CHARS}
                  placeholder={t`Pull requests nobody looked at for two days, and flaky tests.`}
                  className='min-h-16 md:text-[13px]'
                  onSave={(focus) => saveLook({ focus })}
                />
              </div>
              <div className='flex flex-wrap items-center gap-2 text-[13px] text-fg2'>
                <Select
                  value={String(lookAround.everyHours)}
                  onValueChange={(value) => void saveLook({ everyHours: Number(value) })}
                >
                  <SelectTrigger size='sm' aria-label={t`How often`}>
                    <SelectValue>
                      {plural(lookAround.everyHours, { one: 'Every hour', other: 'Every # hours' })}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    <SelectGroup>
                      {LOOK_EVERY_HOURS.map((hours) => (
                        <SelectItem key={hours} value={String(hours)}>
                          {plural(hours, { one: 'Every hour', other: 'Every # hours' })}
                        </SelectItem>
                      ))}
                    </SelectGroup>
                  </SelectContent>
                </Select>
                <Trans>from</Trans>
                <HourSelect
                  label={t`From`}
                  value={lookAround.fromHour}
                  hours={HOURS.filter((hour) => hour < lookAround.toHour)}
                  onChange={(fromHour) => void saveLook({ fromHour })}
                />
                <Trans>to</Trans>
                <HourSelect
                  label={t`To`}
                  value={lookAround.toHour}
                  hours={HOURS.filter((hour) => hour > lookAround.fromHour)}
                  onChange={(toHour) => void saveLook({ toHour })}
                />
              </div>
              <label className='flex w-fit items-center gap-2 text-[13px] text-fg2'>
                <Switch
                  size='sm'
                  checked={lookAround.weekdaysOnly}
                  onCheckedChange={(weekdaysOnly) => void saveLook({ weekdaysOnly })}
                />
                <Trans>Only on weekdays</Trans>
              </label>
            </div>
          ) : null}
        </BotField>
        <BotField label={t`Notifications`} hint={<Trans>The Inbox still lists everything.</Trans>}>
          <Select
            value={bot.notify}
            onValueChange={(value) => {
              const option = BOT_NOTIFY.find((item) => item.id === value)
              if (option) void save({ notify: option.id })
            }}
          >
            <SelectTrigger size='sm' aria-label={t`Notifications`} className='h-8'>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectGroup>
                {BOT_NOTIFY.map((option) => (
                  <SelectItem key={option.id} value={option.id}>
                    {translate(option.label)}
                  </SelectItem>
                ))}
              </SelectGroup>
            </SelectContent>
          </Select>
        </BotField>
        <BotField
          label={t`Home folder`}
          htmlFor='bot-home'
          hint={<Trans>Its scratch space. Soul, memory and skills live in your Memory vault.</Trans>}
        >
          <SavedText
            id='bot-home'
            value={bot.homeFolder}
            isRequired
            className='h-8 font-mono md:text-[13px]'
            onSave={(homeFolder) => save({ homeFolder })}
          />
        </BotField>
        <BotField label={t`Export`} hint={<Trans>Its soul, skills and triggers in one file you can share.</Trans>}>
          <Button
            size='sm'
            variant='secondary'
            className='w-fit'
            onClick={() => setDialog({ kind: 'export', botId: bot.id })}
          >
            <Trans>Export bot…</Trans>
          </Button>
        </BotField>
        <BotField label={t`Delete`} hint={<Trans>Its workers stay as threads in their projects.</Trans>}>
          <Button size='sm' variant='destructive' className='w-fit' onClick={() => setIsConfirmingDelete(true)}>
            <Trans>Delete bot</Trans>
          </Button>
        </BotField>
      </div>
      <AlertDialog open={isConfirmingDelete} onOpenChange={setIsConfirmingDelete}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              <Trans>Delete {name}?</Trans>
            </AlertDialogTitle>
            <AlertDialogDescription>
              <Trans>
                Its chat is deleted and its soul, memory and skills go to the Trash. Its workers stay as threads in
                their projects, and its home folder stays.
              </Trans>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>
              <Trans>Cancel</Trans>
            </AlertDialogCancel>
            <AlertDialogAction variant='destructive' onClick={() => void handleDelete()}>
              <Trans>Delete</Trans>
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}

type HourSelectProps = {
  label: string
  value: number
  hours: ReadonlyArray<number>
  onChange: (hour: number) => void
}

const HourSelect = ({ label, value, hours, onChange }: HourSelectProps) => (
  <Select value={String(value)} onValueChange={(next) => onChange(Number(next))}>
    <SelectTrigger size='sm' aria-label={label} className='tabular-nums'>
      <SelectValue />
    </SelectTrigger>
    <SelectContent className='max-h-72'>
      <SelectGroup>
        {hours.map((hour) => (
          <SelectItem key={hour} value={String(hour)}>
            {formatClock(new Date(2000, 0, 1, hour))}
          </SelectItem>
        ))}
      </SelectGroup>
    </SelectContent>
  </Select>
)

type SavedTextProps = {
  id: string
  value: string
  maxLength?: number
  placeholder?: string
  isRequired?: boolean
  isLong?: boolean
  className?: string
  onSave: (value: string) => Promise<unknown>
}

const SavedText = ({ id, value, maxLength, placeholder, isRequired, isLong, className, onSave }: SavedTextProps) => {
  const [draft, setDraft] = useState<string | null>(null)

  const commit = async () => {
    if (draft === null) return
    const next = draft.trim()
    if (next !== value && !(isRequired && next === '')) await onSave(next)
    // Shows what is really saved: the old text again when Rust refused the new one.
    setDraft(null)
  }

  const handleKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.nativeEvent.isComposing) return
    if (event.key === 'Enter' && !isLong) event.currentTarget.blur()
    if (event.key === 'Escape') setDraft(null)
  }

  const shared = {
    id,
    value: draft ?? value,
    maxLength,
    placeholder,
    className,
    spellCheck: isLong,
    autoComplete: 'off',
    onKeyDown: handleKeyDown,
    onBlur: () => void commit()
  }
  return isLong ? (
    <Textarea {...shared} onChange={(event) => setDraft(event.target.value)} />
  ) : (
    <Input {...shared} onChange={(event) => setDraft(event.target.value)} />
  )
}
