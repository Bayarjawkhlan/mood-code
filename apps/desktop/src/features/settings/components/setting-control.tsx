import { Plural, useLingui } from '@lingui/react/macro'
import { RadioGroup as RadioGroupPrimitive } from 'radix-ui'
import { AccessNotches } from '@/components/access-notches'
import { Segmented } from '@/components/segmented'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import { SuggestionProviderSelect } from '@/features/code-suggestions/components/provider-select'
import { SetupEditor } from '@/features/code-suggestions/components/setup-editor'
import { MusicPlacePicker } from '@/features/music/components/music-place-picker'
import { NotificationSoundSelect } from '@/features/notifications/components/notification-sound-select'
import { SoundVolumeSlider } from '@/features/notifications/components/sound-volume-slider'
import { IconThemeSelect } from '@/features/plugins/components/icon-theme-select'
import { AgentsSimulatorSwitch } from '@/features/simulators/components/agents-simulator-switch'
import { SchemeControl } from '@/features/themes/components/scheme-control'
import { ThemePicker } from '@/features/themes/components/theme-picker'
import { DictateAnywhereSwitch } from '@/features/voice/components/dictate-anywhere-switch'
import { TriggerKeyRecorder } from '@/features/voice/components/trigger-key-recorder'
import { WorktreeLocationInput } from '@/features/worktrees/components/worktree-location-input'
import { useTranslate } from '@/lib/i18n'
import type { Label } from '@/lib/i18n'
import {
  ACCESS_OPTIONS,
  AGENT_CREDITS_OPTIONS,
  AUTO_SAVE_OPTIONS,
  AUTO_SETTLE_DAYS,
  CHAT_WIDTH_OPTIONS,
  CONTRAST_OPTIONS,
  DIFF_COLOR_OPTIONS,
  DIFF_CONTEXT_OPTIONS,
  DIFF_FILES_OPTIONS,
  DIFF_LAYOUT_OPTIONS,
  EDITOR_INDENT_OPTIONS,
  EDITOR_WHITESPACE_OPTIONS,
  ENTER_WHILE_WORKING_OPTIONS,
  FAST_SCROLL_SPEED_OPTIONS,
  FONT_SIZES,
  HTML_PAGE_OPTIONS,
  IDE_SIDEBAR_SIDE_OPTIONS,
  INTERFACE_FONT_SIZES,
  KEEP_LOADED_OPTIONS,
  LANGUAGE_OPTIONS,
  MERGE_WITH_OPTIONS,
  MOTION_OPTIONS,
  OPEN_THREAD_OPTIONS,
  OPTION_AS_ALT_OPTIONS,
  POMODORO_BREAK_MINUTES,
  POMODORO_FOCUS_MINUTES,
  POMODORO_HOLD_OPTIONS,
  POMODORO_LONG_BREAK_EVERY,
  POMODORO_START_OPTIONS,
  PROJECT_ORDER_OPTIONS,
  QUIT_OPTIONS,
  ROW_SPACING_OPTIONS,
  SCROLLBACK_OPTIONS,
  SCROLL_SPEED_OPTIONS,
  SEND_WITH_OPTIONS,
  SILENCE_STOP_OPTIONS,
  SUB_THREADS_MAX,
  SUB_THREAD_DEPTH,
  TERMINAL_CURSOR_OPTIONS,
  TERMINAL_GPU_OPTIONS,
  TERMINAL_LINE_HEIGHT_OPTIONS,
  THREAD_GROUPING_OPTIONS,
  THREAD_ORDER_OPTIONS,
  THREAD_TIME_OPTIONS,
  TIME_FORMAT_OPTIONS,
  TOOL_CALL_OPTIONS,
  UPDATE_IMPORTS_OPTIONS,
  USAGE_DISPLAY_OPTIONS,
  WORKTREE_INACTIVE_DAYS,
  WORKTREE_SETTLED_DAYS,
  WORKTREE_SETTLED_OPTIONS
} from '../constants'
import { clampWorktreeDays } from '../options'
import { useSettings } from '../store'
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
import { JobReviewerModelSelect, JobReviewerSelect } from './job-reviewer-select'
import { MicrophoneSelect } from './microphone-select'
import { NewThreadProjectSelect } from './new-thread-project-select'
import { PomodoroNumber } from './pomodoro-number'
import { SidebarDialogButton } from './sidebar-dialog-button'
import { SnoozePresetsEditor } from './snooze-presets-editor'
import { TitleAgentSelect } from './title-agent-select'
import { TitleModelSelect } from './title-model-select'
import { VoiceDictionaryEditor } from './voice-dictionary-editor'

type SettingControlProps = { field: SettingsField; id: string; describedBy: string }

export const SettingControl = ({ field, id, describedBy }: SettingControlProps) => {
  const { t } = useLingui()
  const settings = useSettings()

  switch (field) {
    case 'theme':
      return <ThemePicker id={id} describedBy={describedBy} />
    case 'themeFollowsSystem':
      return <SchemeControl labelledBy={`${id}-label`} describedBy={describedBy} />
    case 'iconTheme':
      return <IconThemeSelect id={id} describedBy={describedBy} />
    case 'editorFontSize':
    case 'terminalFontSize':
      return (
        <NumberField
          id={id}
          describedBy={describedBy}
          value={settings[field]}
          range={{ min: FONT_SIZES[0], max: FONT_SIZES[FONT_SIZES.length - 1] ?? FONT_SIZES[0] }}
          unit={t`px`}
          onChange={(size) => settings.update({ [field]: size })}
        />
      )
    case 'notifySound':
      return <NotificationSoundSelect id={id} describedBy={describedBy} />
    case 'notifySoundVolume':
      return <SoundVolumeSlider id={id} describedBy={describedBy} />
    case 'quitMode':
      return <OptionSelect field={field} options={QUIT_OPTIONS} id={id} describedBy={describedBy} />
    case 'pomodoroStart':
      return <OptionSelect field={field} options={POMODORO_START_OPTIONS} id={id} describedBy={describedBy} />
    case 'pomodoroHoldSeconds':
      return <OptionSelect field={field} options={POMODORO_HOLD_OPTIONS} id={id} describedBy={describedBy} />
    case 'pomodoroFocusMinutes':
      return <PomodoroNumber field={field} range={POMODORO_FOCUS_MINUTES} id={id} describedBy={describedBy} />
    case 'pomodoroBreakMinutes':
    case 'pomodoroLongBreakMinutes':
      return <PomodoroNumber field={field} range={POMODORO_BREAK_MINUTES} id={id} describedBy={describedBy} />
    case 'pomodoroLongBreakEvery':
      return <PomodoroNumber field={field} range={POMODORO_LONG_BREAK_EVERY} id={id} describedBy={describedBy} />
    case 'threadTimes':
      return <OptionSelect field={field} options={THREAD_TIME_OPTIONS} id={id} describedBy={describedBy} />
    case 'projectOrder':
      return <OptionSelect field={field} options={PROJECT_ORDER_OPTIONS} id={id} describedBy={describedBy} />
    case 'threadOrder':
      return <OptionSelect field={field} options={THREAD_ORDER_OPTIONS} id={id} describedBy={describedBy} />
    case 'threadGrouping':
      return <OptionSelect field={field} options={THREAD_GROUPING_OPTIONS} id={id} describedBy={describedBy} />
    case 'rowSpacing':
      return <OptionSelect field={field} options={ROW_SPACING_OPTIONS} id={id} describedBy={describedBy} />
    case 'rowLayout':
    case 'hoverCardLines':
    case 'sidebarItems':
      return <SidebarDialogButton field={field} id={id} describedBy={describedBy} />
    case 'musicPlace':
      return <MusicPlacePicker id={id} describedBy={describedBy} />
    case 'worktreeWhenSettled':
      return <OptionSelect field={field} options={WORKTREE_SETTLED_OPTIONS} id={id} describedBy={describedBy} />
    case 'timeFormat':
      return <OptionSelect field={field} options={TIME_FORMAT_OPTIONS} id={id} describedBy={describedBy} />
    case 'language':
      return <OptionSelect field={field} options={LANGUAGE_OPTIONS} id={id} describedBy={describedBy} />
    case 'chatWidth':
      return <OptionSelect field={field} options={CHAT_WIDTH_OPTIONS} id={id} describedBy={describedBy} />
    case 'ideSidebarSide':
      return <OptionSelect field={field} options={IDE_SIDEBAR_SIDE_OPTIONS} id={id} describedBy={describedBy} />
    case 'editorIndent':
      return <OptionSelect field={field} options={EDITOR_INDENT_OPTIONS} id={id} describedBy={describedBy} />
    case 'editorWhitespace':
      return <OptionSelect field={field} options={EDITOR_WHITESPACE_OPTIONS} id={id} describedBy={describedBy} />
    case 'editorRulers':
      return (
        <Input
          id={id}
          aria-describedby={describedBy}
          value={settings.editorRulers}
          onChange={(event) => settings.update({ editorRulers: event.target.value.replace(/[^\d\s,]/g, '') })}
          placeholder={t`None`}
          inputMode='numeric'
          autoComplete='off'
          className='w-32 font-mono tabular-nums md:text-[13px]'
        />
      )
    case 'autoSave':
      return <OptionSelect field={field} options={AUTO_SAVE_OPTIONS} id={id} describedBy={describedBy} />
    case 'updateImportsOnMove':
      return <OptionSelect field={field} options={UPDATE_IMPORTS_OPTIONS} id={id} describedBy={describedBy} />
    case 'sendWith':
      return <OptionSelect field={field} options={SEND_WITH_OPTIONS} id={id} describedBy={describedBy} />
    case 'enterWhileWorking':
      return <OptionSelect field={field} options={ENTER_WHILE_WORKING_OPTIONS} id={id} describedBy={describedBy} />
    case 'openThreadAt':
      return <OptionSelect field={field} options={OPEN_THREAD_OPTIONS} id={id} describedBy={describedBy} />
    case 'toolCalls':
      return <OptionSelect field={field} options={TOOL_CALL_OPTIONS} id={id} describedBy={describedBy} />
    case 'htmlPages':
      return <OptionSelect field={field} options={HTML_PAGE_OPTIONS} id={id} describedBy={describedBy} />
    case 'diffLayout':
      return <OptionSelect field={field} options={DIFF_LAYOUT_OPTIONS} id={id} describedBy={describedBy} />
    case 'diffFilesStart':
      return <OptionSelect field={field} options={DIFF_FILES_OPTIONS} id={id} describedBy={describedBy} />
    case 'mergeWith':
      return <OptionSelect field={field} options={MERGE_WITH_OPTIONS} id={id} describedBy={describedBy} />
    case 'agentCredits':
      return <OptionSelect field={field} options={AGENT_CREDITS_OPTIONS} id={id} describedBy={describedBy} />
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
    case 'terminalCursor':
      return <OptionSelect field={field} options={TERMINAL_CURSOR_OPTIONS} id={id} describedBy={describedBy} />
    case 'terminalLineHeight':
      return <OptionSelect field={field} options={TERMINAL_LINE_HEIGHT_OPTIONS} id={id} describedBy={describedBy} />
    case 'contrast':
      return <OptionSelect field={field} options={CONTRAST_OPTIONS} id={id} describedBy={describedBy} />
    case 'motion':
      return <OptionSelect field={field} options={MOTION_OPTIONS} id={id} describedBy={describedBy} />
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
    case 'voiceDictionary':
      return <VoiceDictionaryEditor id={id} describedBy={describedBy} />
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
        <NumberField
          id={id}
          describedBy={describedBy}
          value={settings.interfaceFontSize}
          range={{
            min: INTERFACE_FONT_SIZES[0],
            max: INTERFACE_FONT_SIZES[INTERFACE_FONT_SIZES.length - 1] ?? INTERFACE_FONT_SIZES[0]
          }}
          unit={t`px`}
          onChange={(size) => settings.update({ interfaceFontSize: size })}
        />
      )
    case 'codeFontFamily':
      return <FontPicker kind='code' id={id} describedBy={describedBy} />
    case 'terminalFontFamily':
      return <FontPicker kind='terminal' id={id} describedBy={describedBy} />
    case 'interfaceFontFamily':
      return <FontPicker kind='interface' id={id} describedBy={describedBy} />
    case 'userThemes':
    case 'pluginThemes':
    case 'snippets':
    case 'hiddenTabs':
    case 'skippedUpdateVersion':
    case 'projectChecks':
    case 'fileViews':
    case 'lastMergeMethod':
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
            className='h-7 w-16 font-mono tabular-nums md:text-[13px]'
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
            className='h-7 w-16 font-mono tabular-nums md:text-[13px]'
          />
          <Plural value={settings.worktreeInactiveDays} one='day' other='days' />
        </div>
      )
    case 'worktreeSettledDays':
      return (
        <div className='flex items-center gap-2 text-[13px] text-muted-foreground'>
          <Input
            id={id}
            aria-describedby={describedBy}
            type='number'
            inputMode='numeric'
            min={WORKTREE_SETTLED_DAYS.min}
            max={WORKTREE_SETTLED_DAYS.max}
            step={1}
            value={settings.worktreeSettledDays}
            onChange={(event) => {
              const days = event.target.valueAsNumber
              if (Number.isFinite(days)) settings.update({ worktreeSettledDays: clampWorktreeDays(days) })
            }}
            className='h-7 w-16 font-mono tabular-nums md:text-[13px]'
          />
          <Plural value={settings.worktreeSettledDays} one='day' other='days' />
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
          className='h-7 w-16 font-mono tabular-nums md:text-[13px]'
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
            className='h-7 w-16 font-mono tabular-nums md:text-[13px]'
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
    case 'hoverCard':
    case 'chatCodeWrap':
    case 'terminalCursorBlink':
    case 'cacheCountdown':
    case 'diffHideWhitespace':
    case 'diffWordWrap':
    case 'diffLineNumbers':
    case 'suggestPrompts':
    case 'threadTitles':
    case 'resumeAfterLimit':
    case 'snoozeUntilLimitReset':
    case 'autoSettleKeepUnread':
    case 'autoSettleKeepOpenPr':
    case 'settleMerged':
    case 'usageModelWindows':
    case 'pomodoroLongBreak':
    case 'pomodoroSound':
    case 'pomodoroPausesMusic':
    case 'simulatorsInTopBar':
    case 'simulatorColdBoot':
    case 'autoSettle':
    case 'settleScheduleRuns':
    case 'subThreadsOtherProviders':
    case 'subThreadsAutoClose':
    case 'coordinatorsApprove':
    case 'notifyToast':
    case 'notifyFinished':
    case 'notifyNeedsInput':
    case 'notifyFailed':
    case 'notifyUsageLimit':
    case 'notifyTerminalBell':
    case 'notifyOnlyInBackground':
    case 'notifySkipShownThread':
    case 'dockBadge':
    case 'musicShown':
    case 'editorWordWrap':
    case 'editorBreadcrumbs':
    case 'editorStickyScroll':
    case 'editorPreviewTabs':
    case 'formatOnSave':
    case 'trimTrailingSpaces':
    case 'finalNewline':
    case 'askBeforeClosing':
    case 'languageFeatures':
    case 'editorChangeMarks':
    case 'editorBlame':
    case 'editorIndentGuides':
    case 'editorBracketColors':
    case 'editorLinkedTags':
    case 'editorEmmet':
    case 'codeSuggestions':
    case 'codeSuggestionsAutomatic':
    case 'organizeImportsOnSave':
    case 'editorInlayHints':
    case 'editorSemanticColors':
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
    case 'voiceRemoveFillers':
    case 'autoCheckUpdates':
      return (
        <Switch
          id={id}
          aria-describedby={describedBy}
          checked={settings[field]}
          onCheckedChange={(checked) => settings.update({ [field]: checked })}
        />
      )
    case 'codeSuggestionProvider':
      return <SuggestionProviderSelect id={id} describedBy={describedBy} />
    case 'codeSuggestionSetups':
      return <SetupEditor id={id} describedBy={describedBy} />
    case 'voiceAnywhere':
      return <DictateAnywhereSwitch id={id} describedBy={describedBy} />
    case 'voiceAnywhereKey':
      return <TriggerKeyRecorder id={id} describedBy={describedBy} />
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
    case 'titleAgent':
      return <TitleAgentSelect id={id} describedBy={describedBy} />
    case 'titleModel':
      return <TitleModelSelect id={id} describedBy={describedBy} />
    case 'jobReviewer':
      return <JobReviewerSelect id={id} describedBy={describedBy} />
    case 'jobReviewerModel':
      return <JobReviewerModelSelect id={id} describedBy={describedBy} />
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
    case 'access':
      return <AccessCards id={id} describedBy={describedBy} />
  }
}

type OptionFieldName =
  | 'pomodoroStart'
  | 'pomodoroHoldSeconds'
  | 'quitMode'
  | 'threadTimes'
  | 'threadGrouping'
  | 'projectOrder'
  | 'threadOrder'
  | 'rowSpacing'
  | 'worktreeWhenSettled'
  | 'timeFormat'
  | 'language'
  | 'chatWidth'
  | 'ideSidebarSide'
  | 'editorIndent'
  | 'editorWhitespace'
  | 'autoSave'
  | 'updateImportsOnMove'
  | 'sendWith'
  | 'enterWhileWorking'
  | 'openThreadAt'
  | 'toolCalls'
  | 'htmlPages'
  | 'diffLayout'
  | 'diffFilesStart'
  | 'mergeWith'
  | 'agentCredits'
  | 'diffContext'
  | 'usageDisplay'
  | 'terminalOptionAsAlt'
  | 'terminalScrollSpeed'
  | 'terminalFastScrollSpeed'
  | 'terminalScrollback'
  | 'terminalGpu'
  | 'terminalCursor'
  | 'terminalLineHeight'
  | 'contrast'
  | 'motion'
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

  if (options.length <= SEGMENTED_MAX && options.every((option) => !option.hint)) {
    return (
      <Segmented
        value={value}
        options={options}
        onChange={(next) => update({ [field]: next })}
        labelledBy={`${id}-label`}
        describedBy={describedBy}
        className='max-w-full shrink [&>button]:min-w-0 [&>button]:truncate max-[960px]:[&>button]:px-1.5'
      />
    )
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

const SEGMENTED_MAX = 4

type NumberFieldProps = {
  id: string
  describedBy: string
  value: number
  range: { min: number; max: number }
  unit?: string
  onChange: (value: number) => void
}

const NumberField = ({ id, describedBy, value, range, unit, onChange }: NumberFieldProps) => (
  <div className='flex items-center gap-2 text-[13px] text-muted-foreground'>
    <Input
      id={id}
      aria-describedby={describedBy}
      type='number'
      inputMode='numeric'
      min={range.min}
      max={range.max}
      step={1}
      value={value}
      onChange={(event) => {
        const next = event.target.valueAsNumber
        if (Number.isFinite(next)) onChange(Math.min(range.max, Math.max(range.min, Math.round(next))))
      }}
      className='h-7 w-16 font-mono tabular-nums md:text-[13px]'
    />
    {unit ? <span className='font-mono text-xs'>{unit}</span> : null}
  </div>
)

const AccessCards = ({ id, describedBy }: { id: string; describedBy: string }) => {
  const translate = useTranslate()
  const access = useSettings((state) => state.access)
  const update = useSettings((state) => state.update)

  return (
    <RadioGroupPrimitive.Root
      id={id}
      aria-labelledby={`${id}-label`}
      aria-describedby={describedBy}
      value={access}
      onValueChange={(value) => {
        const option = ACCESS_OPTIONS.find((candidate) => candidate.id === value)
        if (option) update({ access: option.id })
      }}
      className='grid w-full grid-cols-4 gap-2'
    >
      {ACCESS_OPTIONS.map((option, level) => (
        <RadioGroupPrimitive.Item
          key={option.id}
          value={option.id}
          className='group flex flex-col items-start gap-1.5 rounded-sm border border-line p-3 text-left outline-none hover:border-line2 focus-visible:ring-2 focus-visible:ring-ring aria-checked:border-foreground'
        >
          <span className='flex items-center gap-2 text-foreground'>
            <span className='flex size-3.5 items-center justify-center rounded-full border border-muted-foreground group-aria-checked:border-foreground'>
              <span className='size-1.5 rounded-full bg-foreground opacity-0 group-aria-checked:opacity-100' />
            </span>
            <AccessNotches level={level} />
          </span>
          <span className='text-[13.5px] font-medium text-foreground'>{translate(option.label)}</span>
          <span className='text-[12.5px] leading-4.5 text-muted-foreground'>{translate(option.description)}</span>
        </RadioGroupPrimitive.Item>
      ))}
    </RadioGroupPrimitive.Root>
  )
}
