import { Plural, Trans, useLingui } from '@lingui/react/macro'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import { NotificationSoundSelect } from '@/features/notifications/components/notification-sound-select'
import { SoundVolumeSlider } from '@/features/notifications/components/sound-volume-slider'
import { IconThemeSelect } from '@/features/plugins/components/icon-theme-select'
import { AgentsSimulatorSwitch } from '@/features/simulators/components/agents-simulator-switch'
import { ThemePicker } from '@/features/themes/components/theme-picker'
import { WorktreeLocationInput } from '@/features/worktrees/components/worktree-location-input'
import { useTranslate } from '@/lib/i18n'
import type { Label } from '@/lib/i18n'
import type { Access } from '@/lib/ipc'
import {
  ACCESS_OPTIONS,
  AUTO_SETTLE_DAYS,
  CHAT_WIDTH_OPTIONS,
  DIFF_COLOR_OPTIONS,
  DIFF_CONTEXT_OPTIONS,
  DIFF_LAYOUT_OPTIONS,
  FAST_SCROLL_SPEED_OPTIONS,
  FONT_SIZES,
  IDE_SIDEBAR_SIDE_OPTIONS,
  INTERFACE_FONT_SIZES,
  KEEP_LOADED_OPTIONS,
  LANGUAGE_OPTIONS,
  OPTION_AS_ALT_OPTIONS,
  QUIT_OPTIONS,
  SCROLLBACK_OPTIONS,
  SCROLL_SPEED_OPTIONS,
  SEND_WITH_OPTIONS,
  SILENCE_STOP_OPTIONS,
  SUB_THREADS_MAX,
  SUB_THREAD_DEPTH,
  TERMINAL_GPU_OPTIONS,
  THREAD_TIME_OPTIONS,
  TIME_FORMAT_OPTIONS,
  TOOL_CALL_OPTIONS,
  USAGE_DISPLAY_OPTIONS,
  WORKTREE_INACTIVE_DAYS
} from '../constants'
import { DEFAULT_SETTINGS, useSettings } from '../store'
import type { Settings, SettingsField } from '../types'
import {
  clampInactiveDays,
  clampSettleDays,
  clampSubThreadDepth,
  clampSubThreadsMax,
  voiceLanguageOptions
} from '../utils'
import { CommitAgentSelect } from './commit-agent-select'
import { CommitModelSelect } from './commit-model-select'
import { DefaultAgentSelect, DefaultEffortSelect, DefaultModelSelect } from './default-agent-select'
import { FallbackChainEditor } from './fallback-chain-editor'
import { FontPicker } from './font-picker'
import { MicrophoneSelect } from './microphone-select'
import { NewThreadProjectSelect } from './new-thread-project-select'
import { SnoozePresetsEditor } from './snooze-presets-editor'

type SettingControlProps = { field: SettingsField; id: string; describedBy: string }

export const SettingControl = ({ field, id, describedBy }: SettingControlProps) => {
  const { t } = useLingui()
  const translate = useTranslate()
  const settings = useSettings()

  switch (field) {
    case 'theme':
      return <ThemePicker id={id} describedBy={describedBy} />
    case 'iconTheme':
      return <IconThemeSelect id={id} describedBy={describedBy} />
    case 'editorFontSize':
    case 'terminalFontSize':
      return (
        <Select value={String(settings[field])} onValueChange={(value) => settings.update({ [field]: Number(value) })}>
          <SelectTrigger id={id} aria-describedby={describedBy} className='w-44 text-[13px]'>
            <SelectValue />
          </SelectTrigger>
          <SelectContent position='popper' align='end'>
            <SelectGroup>
              {FONT_SIZES.map((size) => (
                <SelectItem key={size} value={String(size)} className='text-[13px]'>
                  <Trans>{size} px</Trans>
                </SelectItem>
              ))}
            </SelectGroup>
          </SelectContent>
        </Select>
      )
    case 'notifySound':
      return <NotificationSoundSelect id={id} describedBy={describedBy} />
    case 'notifySoundVolume':
      return <SoundVolumeSlider id={id} describedBy={describedBy} />
    case 'quitMode':
      return <OptionSelect field={field} options={QUIT_OPTIONS} id={id} describedBy={describedBy} />
    case 'threadTimes':
      return <OptionSelect field={field} options={THREAD_TIME_OPTIONS} id={id} describedBy={describedBy} />
    case 'timeFormat':
      return <OptionSelect field={field} options={TIME_FORMAT_OPTIONS} id={id} describedBy={describedBy} />
    case 'language':
      return <OptionSelect field={field} options={LANGUAGE_OPTIONS} id={id} describedBy={describedBy} />
    case 'chatWidth':
      return <OptionSelect field={field} options={CHAT_WIDTH_OPTIONS} id={id} describedBy={describedBy} />
    case 'ideSidebarSide':
      return <OptionSelect field={field} options={IDE_SIDEBAR_SIDE_OPTIONS} id={id} describedBy={describedBy} />
    case 'sendWith':
      return <OptionSelect field={field} options={SEND_WITH_OPTIONS} id={id} describedBy={describedBy} />
    case 'toolCalls':
      return <OptionSelect field={field} options={TOOL_CALL_OPTIONS} id={id} describedBy={describedBy} />
    case 'diffLayout':
      return <OptionSelect field={field} options={DIFF_LAYOUT_OPTIONS} id={id} describedBy={describedBy} />
    case 'diffContext':
      return <OptionSelect field={field} options={DIFF_CONTEXT_OPTIONS} id={id} describedBy={describedBy} />
    case 'usageDisplay':
      return <OptionSelect field={field} options={USAGE_DISPLAY_OPTIONS} id={id} describedBy={describedBy} />
    case 'terminalOptionAsAlt':
      return <OptionSelect field={field} options={OPTION_AS_ALT_OPTIONS} id={id} describedBy={describedBy} />
    case 'terminalScrollSpeed':
      return <OptionSelect field={field} options={SCROLL_SPEED_OPTIONS} id={id} describedBy={describedBy} />
    case 'terminalFastScrollSpeed':
      return <OptionSelect field={field} options={FAST_SCROLL_SPEED_OPTIONS} id={id} describedBy={describedBy} />
    case 'terminalScrollback':
      return <OptionSelect field={field} options={SCROLLBACK_OPTIONS} id={id} describedBy={describedBy} />
    case 'terminalGpu':
      return <OptionSelect field={field} options={TERMINAL_GPU_OPTIONS} id={id} describedBy={describedBy} />
    case 'voiceSilenceStop':
      return <OptionSelect field={field} options={SILENCE_STOP_OPTIONS} id={id} describedBy={describedBy} />
    case 'voiceKeepLoaded':
      return <OptionSelect field={field} options={KEEP_LOADED_OPTIONS} id={id} describedBy={describedBy} />
    case 'voiceMicrophone':
      return <MicrophoneSelect id={id} describedBy={describedBy} />
    case 'diffColors':
      return <DiffColorsSelect id={id} describedBy={describedBy} />
    case 'snoozePresets':
      return <SnoozePresetsEditor id={id} describedBy={describedBy} />
    case 'newThreadProject':
      return <NewThreadProjectSelect id={id} describedBy={describedBy} />
    case 'defaultEffort':
      return <DefaultEffortSelect id={id} describedBy={describedBy} />
    case 'fallbackChain':
      return <FallbackChainEditor id={id} describedBy={describedBy} />
    case 'interfaceFontSize':
      return (
        <Select
          value={String(settings.interfaceFontSize)}
          onValueChange={(value) => settings.update({ interfaceFontSize: Number(value) })}
        >
          <SelectTrigger id={id} aria-describedby={describedBy} className='w-44 text-[13px]'>
            <SelectValue />
          </SelectTrigger>
          <SelectContent position='popper' align='end'>
            <SelectGroup>
              {INTERFACE_FONT_SIZES.map((size) => (
                <SelectItem key={size} value={String(size)} className='text-[13px]'>
                  {size === DEFAULT_SETTINGS.interfaceFontSize ? t`${size} (standard)` : size}
                </SelectItem>
              ))}
            </SelectGroup>
          </SelectContent>
        </Select>
      )
    case 'codeFontFamily':
      return <FontPicker kind='code' id={id} describedBy={describedBy} />
    case 'interfaceFontFamily':
      return <FontPicker kind='interface' id={id} describedBy={describedBy} />
    case 'userThemes':
    case 'skippedUpdateVersion':
      return null
    case 'autoSettleDays':
      return (
        <div className='flex items-center gap-2 text-[13px] text-muted-foreground'>
          <Input
            id={id}
            aria-describedby={describedBy}
            type='number'
            inputMode='numeric'
            min={AUTO_SETTLE_DAYS.min}
            max={AUTO_SETTLE_DAYS.max}
            step={1}
            disabled={!settings.autoSettle}
            value={settings.autoSettleDays}
            onChange={(event) => {
              const days = event.target.valueAsNumber
              if (Number.isFinite(days)) settings.update({ autoSettleDays: clampSettleDays(days) })
            }}
            className='w-20 tabular-nums md:text-[13px]'
          />
          <Plural value={settings.autoSettleDays} one='day' other='days' />
        </div>
      )
    case 'worktreeInactiveDays':
      return (
        <div className='flex items-center gap-2 text-[13px] text-muted-foreground'>
          <Input
            id={id}
            aria-describedby={describedBy}
            type='number'
            inputMode='numeric'
            min={WORKTREE_INACTIVE_DAYS.min}
            max={WORKTREE_INACTIVE_DAYS.max}
            step={1}
            value={settings.worktreeInactiveDays}
            onChange={(event) => {
              const days = event.target.valueAsNumber
              if (Number.isFinite(days)) settings.update({ worktreeInactiveDays: clampInactiveDays(days) })
            }}
            className='w-20 tabular-nums md:text-[13px]'
          />
          <Plural value={settings.worktreeInactiveDays} one='day' other='days' />
        </div>
      )
    case 'subThreadsMax':
      return (
        <Input
          id={id}
          aria-describedby={describedBy}
          type='number'
          inputMode='numeric'
          min={SUB_THREADS_MAX.min}
          max={SUB_THREADS_MAX.max}
          step={1}
          value={settings.subThreadsMax}
          onChange={(event) => {
            const count = event.target.valueAsNumber
            if (Number.isFinite(count)) settings.update({ subThreadsMax: clampSubThreadsMax(count) })
          }}
          className='w-20 tabular-nums md:text-[13px]'
        />
      )
    case 'subThreadDepth':
      return (
        <div className='flex items-center gap-2 text-[13px] text-muted-foreground'>
          <Input
            id={id}
            aria-describedby={describedBy}
            type='number'
            inputMode='numeric'
            min={SUB_THREAD_DEPTH.min}
            max={SUB_THREAD_DEPTH.max}
            step={1}
            value={settings.subThreadDepth}
            onChange={(event) => {
              const depth = event.target.valueAsNumber
              if (Number.isFinite(depth)) settings.update({ subThreadDepth: clampSubThreadDepth(depth) })
            }}
            className='w-20 tabular-nums md:text-[13px]'
          />
          <Plural value={settings.subThreadDepth} one='level' other='levels' />
        </div>
      )
    case 'worktreeLocation':
      return <WorktreeLocationInput id={id} describedBy={describedBy} />
    case 'worktreeBranchPrefix':
      return (
        <Input
          id={id}
          aria-describedby={describedBy}
          value={settings.worktreeBranchPrefix}
          onChange={(event) => settings.update({ worktreeBranchPrefix: event.target.value.replace(/\s/g, '') })}
          placeholder={t`No prefix`}
          spellCheck={false}
          autoComplete='off'
          className='w-44 font-mono md:text-[13px]'
        />
      )
    case 'confirmDeleteThread':
    case 'confirmCloseTerminal':
    case 'confirmTrash':
    case 'keepAwake':
    case 'cacheCountdown':
    case 'diffHideWhitespace':
    case 'diffWordWrap':
    case 'diffLineNumbers':
    case 'resumeAfterLimit':
    case 'snoozeUntilLimitReset':
    case 'autoSettleKeepUnread':
    case 'usageModelWindows':
    case 'simulatorsInTopBar':
    case 'simulatorColdBoot':
    case 'autoSettle':
    case 'settleScheduleRuns':
    case 'subThreadsOtherProviders':
    case 'notifyToast':
    case 'notifyFinished':
    case 'notifyNeedsInput':
    case 'notifyFailed':
    case 'notifyUsageLimit':
    case 'notifyTerminalBell':
    case 'notifyOnlyInBackground':
    case 'notifySkipShownThread':
    case 'dockBadge':
    case 'editorWordWrap':
    case 'formatOnSave':
    case 'languageFeatures':
    case 'commitEditFirst':
    case 'commitAskDefaultBranch':
    case 'prDraft':
    case 'prUseTemplate':
    case 'prFillWithAgent':
    case 'prOpenInBrowser':
    case 'keepMainUpToDate':
    case 'worktreeFromRemote':
    case 'worktreeDeleteWithThread':
    case 'worktreeDeleteMerged':
    case 'worktreeDeleteInactive':
    case 'terminalSuggestions':
    case 'terminalCopyOnSelect':
    case 'terminalRightClickPaste':
    case 'terminalScrollOnInput':
    case 'terminalOsc52':
    case 'terminalBoldBright':
    case 'voiceUseGpu':
    case 'autoCheckUpdates':
      return (
        <Switch
          id={id}
          aria-describedby={describedBy}
          checked={settings[field]}
          onCheckedChange={(checked) => settings.update({ [field]: checked })}
        />
      )
    case 'agentsUseSimulators':
      return <AgentsSimulatorSwitch id={id} describedBy={describedBy} />
    case 'voiceLanguage': {
      const options = voiceLanguageOptions()
      return (
        <Select value={settings.voiceLanguage} onValueChange={(value) => settings.update({ voiceLanguage: value })}>
          <SelectTrigger id={id} aria-describedby={describedBy} className='w-52 text-[13px]'>
            <SelectValue>{options.find((option) => option.id === settings.voiceLanguage)?.label}</SelectValue>
          </SelectTrigger>
          <SelectContent position='popper' align='end' className='max-h-80'>
            <SelectGroup>
              {options.map((option) => (
                <SelectItem key={option.id} value={option.id} className='text-[13px]'>
                  {option.label}
                </SelectItem>
              ))}
            </SelectGroup>
          </SelectContent>
        </Select>
      )
    }
    case 'commitStyleHint':
      return (
        <Textarea
          id={id}
          aria-describedby={describedBy}
          value={settings.commitStyleHint}
          onChange={(event) => settings.update({ commitStyleHint: event.target.value })}
          placeholder={t`Conventional commits, e.g. feat(ui): …`}
          spellCheck={false}
          rows={3}
          className='min-h-16 w-72 resize-y md:text-[13px]'
        />
      )
    case 'commitAgent':
      return <CommitAgentSelect id={id} describedBy={describedBy} />
    case 'commitModel':
      return <CommitModelSelect id={id} describedBy={describedBy} />
    case 'terminalShell':
      return (
        <Input
          id={id}
          aria-describedby={describedBy}
          value={settings.terminalShell}
          onChange={(event) => settings.update({ terminalShell: event.target.value })}
          placeholder={t`Login shell`}
          spellCheck={false}
          autoComplete='off'
          className='w-52 font-mono md:text-[13px]'
        />
      )
    case 'defaultAgent':
      return <DefaultAgentSelect id={id} describedBy={describedBy} />
    case 'defaultModel':
      return <DefaultModelSelect id={id} describedBy={describedBy} />
    case 'access': {
      const current = ACCESS_OPTIONS.find((option) => option.id === settings.access)
      return (
        <Select value={settings.access} onValueChange={(value) => settings.update({ access: value as Access })}>
          <SelectTrigger id={id} aria-describedby={describedBy} className='w-44 text-[13px]'>
            <SelectValue>{current ? translate(current.label) : null}</SelectValue>
          </SelectTrigger>
          <SelectContent position='popper' align='end' className='w-72'>
            <SelectGroup>
              {ACCESS_OPTIONS.map((option) => (
                <SelectItem key={option.id} value={option.id} className='py-1.5'>
                  <span className='flex flex-col items-start gap-0.5'>
                    <span className='text-[13px]'>{translate(option.label)}</span>
                    <span className='text-xs text-muted-foreground'>{translate(option.description)}</span>
                  </span>
                </SelectItem>
              ))}
            </SelectGroup>
          </SelectContent>
        </Select>
      )
    }
  }
}

type OptionFieldName =
  | 'quitMode'
  | 'threadTimes'
  | 'timeFormat'
  | 'language'
  | 'chatWidth'
  | 'ideSidebarSide'
  | 'sendWith'
  | 'toolCalls'
  | 'diffLayout'
  | 'diffContext'
  | 'usageDisplay'
  | 'terminalOptionAsAlt'
  | 'terminalScrollSpeed'
  | 'terminalFastScrollSpeed'
  | 'terminalScrollback'
  | 'terminalGpu'
  | 'voiceSilenceStop'
  | 'voiceKeepLoaded'

type OptionSelectProps<F extends OptionFieldName> = {
  field: F
  options: ReadonlyArray<{ id: Settings[F]; label: Label; hint?: Label }>
  id: string
  describedBy: string
}

const OptionSelect = <F extends OptionFieldName>({ field, options, id, describedBy }: OptionSelectProps<F>) => {
  const translate = useTranslate()
  const value = useSettings((state) => state[field])
  const update = useSettings((state) => state.update)

  const handleChange = (next: string) => {
    const option = options.find((candidate) => candidate.id === next)
    if (option) update({ [field]: option.id })
  }

  return (
    <Select value={value} onValueChange={handleChange}>
      <SelectTrigger id={id} aria-describedby={describedBy} className='w-44 text-[13px]'>
        <SelectValue>{translate(options.find((option) => option.id === value)?.label ?? '')}</SelectValue>
      </SelectTrigger>
      <SelectContent position='popper' align='end'>
        <SelectGroup>
          {options.map((option) => (
            <SelectItem key={option.id} value={option.id} className='text-[13px]'>
              {option.hint ? (
                <span className='flex flex-col items-start gap-0.5'>
                  <span>{translate(option.label)}</span>
                  <span className='text-xs text-muted-foreground'>{translate(option.hint)}</span>
                </span>
              ) : (
                translate(option.label)
              )}
            </SelectItem>
          ))}
        </SelectGroup>
      </SelectContent>
    </Select>
  )
}

const DiffColorsSelect = ({ id, describedBy }: { id: string; describedBy: string }) => {
  const { t } = useLingui()
  const translate = useTranslate()
  const value = useSettings((state) => state.diffColors)
  const update = useSettings((state) => state.update)

  const handleChange = (next: string) => {
    const option = DIFF_COLOR_OPTIONS.find((candidate) => candidate.id === next)
    if (option) update({ diffColors: option.id })
  }

  const swatches = (option: (typeof DIFF_COLOR_OPTIONS)[number]) => (
    <span aria-hidden className='flex items-center gap-1'>
      <span className='size-2 rounded-full' style={{ backgroundColor: option.deleted }} />
      <span className='size-2 rounded-full' style={{ backgroundColor: option.added }} />
    </span>
  )
  const current = DIFF_COLOR_OPTIONS.find((option) => option.id === value) ?? DIFF_COLOR_OPTIONS[0]
  return (
    <Select value={value} onValueChange={handleChange}>
      <SelectTrigger id={id} aria-describedby={describedBy} className='w-44 text-[13px]'>
        <SelectValue>
          <span className='flex items-center gap-2'>
            {swatches(current)}
            {translate(current.label)}
          </span>
        </SelectValue>
      </SelectTrigger>
      <SelectContent position='popper' align='end'>
        <SelectGroup>
          {DIFF_COLOR_OPTIONS.map((option, index) => (
            <SelectItem key={option.id} value={option.id} className='text-[13px]'>
              {swatches(option)}
              {index === 0 ? t`${translate(option.label)} (default)` : translate(option.label)}
            </SelectItem>
          ))}
        </SelectGroup>
      </SelectContent>
    </Select>
  )
}
