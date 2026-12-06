import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import type { Access, AgentKind } from '@/lib/ipc'
import { cn } from '@/lib/utils'

import {
  ACCESS_OPTIONS,
  AGENT_OPTIONS,
  AUTO_SETTLE_DAYS,
  CHAT_WIDTH_OPTIONS,
  COMMIT_AGENT_OPTIONS,
  DEFAULT_CODE_FONT,
  DIFF_LAYOUT_OPTIONS,
  FONT_SIZES,
  INTERFACE_FONT_SIZES,
  NOTIFICATION_OPTIONS,
  QUIT_OPTIONS,
  SEND_WITH_OPTIONS,
  TIME_FORMAT_OPTIONS,
  TOOL_CALL_OPTIONS
} from '../constants'
import { DEFAULT_SETTINGS, useSettings } from '../store'
import type { CommitAgent, Settings, SettingsField } from '../types'
import { clampSettleDays, voiceLanguageOptions } from '../utils'
import { CommitModelSelect } from './commit-model-select'
import { ThemePicker } from './theme-picker'

type SettingControlProps = { field: SettingsField; id: string; describedBy: string }

export const SettingControl = ({ field, id, describedBy }: SettingControlProps) => {
  const settings = useSettings()

  switch (field) {
    case 'theme':
      return <ThemePicker id={id} describedBy={describedBy} />
    case 'editorFontSize':
    case 'terminalFontSize':
      return (
        <Select value={String(settings[field])} onValueChange={(value) => settings.update({ [field]: Number(value) })}>
          <SelectTrigger id={id} aria-describedby={describedBy} className="w-44 text-[13px]">
            <SelectValue />
          </SelectTrigger>
          <SelectContent position="popper" align="end">
            <SelectGroup>
              {FONT_SIZES.map((size) => (
                <SelectItem key={size} value={String(size)} className="text-[13px]">
                  {size} px
                </SelectItem>
              ))}
            </SelectGroup>
          </SelectContent>
        </Select>
      )
    case 'notifications':
      return <OptionSelect field={field} options={NOTIFICATION_OPTIONS} id={id} describedBy={describedBy} wide />
    case 'quitMode':
      return <OptionSelect field={field} options={QUIT_OPTIONS} id={id} describedBy={describedBy} />
    case 'timeFormat':
      return <OptionSelect field={field} options={TIME_FORMAT_OPTIONS} id={id} describedBy={describedBy} />
    case 'chatWidth':
      return <OptionSelect field={field} options={CHAT_WIDTH_OPTIONS} id={id} describedBy={describedBy} />
    case 'sendWith':
      return <OptionSelect field={field} options={SEND_WITH_OPTIONS} id={id} describedBy={describedBy} />
    case 'toolCalls':
      return <OptionSelect field={field} options={TOOL_CALL_OPTIONS} id={id} describedBy={describedBy} />
    case 'diffLayout':
      return <OptionSelect field={field} options={DIFF_LAYOUT_OPTIONS} id={id} describedBy={describedBy} />
    case 'interfaceFontSize':
      return (
        <Select
          value={String(settings.interfaceFontSize)}
          onValueChange={(value) => settings.update({ interfaceFontSize: Number(value) })}
        >
          <SelectTrigger id={id} aria-describedby={describedBy} className="w-44 text-[13px]">
            <SelectValue />
          </SelectTrigger>
          <SelectContent position="popper" align="end">
            <SelectGroup>
              {INTERFACE_FONT_SIZES.map((size) => (
                <SelectItem key={size} value={String(size)} className="text-[13px]">
                  {size === DEFAULT_SETTINGS.interfaceFontSize ? `${size} (standard)` : size}
                </SelectItem>
              ))}
            </SelectGroup>
          </SelectContent>
        </Select>
      )
    case 'codeFontFamily':
      return (
        <Input
          id={id}
          aria-describedby={describedBy}
          value={settings.codeFontFamily}
          onChange={(event) => settings.update({ codeFontFamily: event.target.value })}
          placeholder={DEFAULT_CODE_FONT}
          spellCheck={false}
          autoComplete="off"
          className="w-72 font-mono md:text-[13px]"
        />
      )
    case 'autoSettleDays':
      return (
        <div className="flex items-center gap-2 text-[13px] text-muted-foreground">
          <Input
            id={id}
            aria-describedby={describedBy}
            type="number"
            inputMode="numeric"
            min={AUTO_SETTLE_DAYS.min}
            max={AUTO_SETTLE_DAYS.max}
            step={1}
            disabled={!settings.autoSettle}
            value={settings.autoSettleDays}
            onChange={(event) => {
              const days = event.target.valueAsNumber
              if (Number.isFinite(days)) settings.update({ autoSettleDays: clampSettleDays(days) })
            }}
            className="w-20 tabular-nums md:text-[13px]"
          />
          {settings.autoSettleDays === 1 ? 'day' : 'days'}
        </div>
      )
    case 'confirmDeleteSession':
    case 'confirmCloseTerminal':
    case 'keepAwake':
    case 'diffHideWhitespace':
    case 'autoSettle':
    case 'settleScheduleRuns':
    case 'notifyToast':
    case 'editorWordWrap':
    case 'formatOnSave':
    case 'commitEditFirst':
    case 'commitAskDefaultBranch':
    case 'terminalSuggestions':
      return (
        <Switch
          id={id}
          aria-describedby={describedBy}
          checked={settings[field]}
          onCheckedChange={(checked) => settings.update({ [field]: checked })}
        />
      )
    case 'voiceLanguage': {
      const options = voiceLanguageOptions()
      return (
        <Select value={settings.voiceLanguage} onValueChange={(value) => settings.update({ voiceLanguage: value })}>
          <SelectTrigger id={id} aria-describedby={describedBy} className="w-52 text-[13px]">
            <SelectValue>{options.find((option) => option.id === settings.voiceLanguage)?.label}</SelectValue>
          </SelectTrigger>
          <SelectContent position="popper" align="end" className="max-h-80">
            <SelectGroup>
              {options.map((option) => (
                <SelectItem key={option.id} value={option.id} className="text-[13px]">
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
          placeholder="Conventional commits, e.g. feat(ui): …"
          spellCheck={false}
          rows={3}
          className="min-h-16 w-72 resize-y md:text-[13px]"
        />
      )
    case 'commitAgent':
      return (
        <Select
          value={settings.commitAgent}
          onValueChange={(value) => settings.update({ commitAgent: value as CommitAgent, commitModel: '' })}
        >
          <SelectTrigger id={id} aria-describedby={describedBy} className="w-44 text-[13px]">
            <SelectValue />
          </SelectTrigger>
          <SelectContent position="popper" align="end">
            <SelectGroup>
              {COMMIT_AGENT_OPTIONS.map((option) => (
                <SelectItem key={option.id} value={option.id} className="text-[13px]">
                  {option.label}
                </SelectItem>
              ))}
            </SelectGroup>
          </SelectContent>
        </Select>
      )
    case 'commitModel':
      return <CommitModelSelect id={id} describedBy={describedBy} />
    case 'terminalShell':
      return (
        <Input
          id={id}
          aria-describedby={describedBy}
          value={settings.terminalShell}
          onChange={(event) => settings.update({ terminalShell: event.target.value })}
          placeholder="Login shell"
          spellCheck={false}
          autoComplete="off"
          className="w-52 font-mono md:text-[13px]"
        />
      )
    case 'defaultAgent':
      return (
        <Select
          value={settings.defaultAgent}
          onValueChange={(value) => settings.update({ defaultAgent: value as AgentKind })}
        >
          <SelectTrigger id={id} aria-describedby={describedBy} className="w-44 text-[13px]">
            <SelectValue />
          </SelectTrigger>
          <SelectContent position="popper" align="end">
            <SelectGroup>
              {AGENT_OPTIONS.map((option) => (
                <SelectItem key={option.id} value={option.id} className="text-[13px]">
                  {option.label}
                </SelectItem>
              ))}
            </SelectGroup>
          </SelectContent>
        </Select>
      )
    case 'access': {
      const current = ACCESS_OPTIONS.find((option) => option.id === settings.access)
      return (
        <Select value={settings.access} onValueChange={(value) => settings.update({ access: value as Access })}>
          <SelectTrigger id={id} aria-describedby={describedBy} className="w-44 text-[13px]">
            <SelectValue>{current?.label}</SelectValue>
          </SelectTrigger>
          <SelectContent position="popper" align="end" className="w-72">
            <SelectGroup>
              {ACCESS_OPTIONS.map((option) => (
                <SelectItem key={option.id} value={option.id} className="py-1.5">
                  <span className="flex flex-col items-start gap-0.5">
                    <span className="text-[13px]">{option.label}</span>
                    <span className="text-xs text-muted-foreground">{option.description}</span>
                  </span>
                </SelectItem>
              ))}
            </SelectGroup>
          </SelectContent>
        </Select>
      )
    }
    case 'claudeModel':
    case 'codexModel':
      return (
        <Input
          id={id}
          aria-describedby={describedBy}
          value={settings[field]}
          onChange={(event) => settings.update({ [field]: event.target.value })}
          placeholder="CLI default"
          spellCheck={false}
          autoComplete="off"
          className="w-44 md:text-[13px]"
        />
      )
  }
}

type OptionFieldName =
  | 'notifications'
  | 'quitMode'
  | 'timeFormat'
  | 'chatWidth'
  | 'sendWith'
  | 'toolCalls'
  | 'diffLayout'

type OptionSelectProps<F extends OptionFieldName> = {
  field: F
  options: ReadonlyArray<{ id: Settings[F]; label: string; hint?: string }>
  id: string
  describedBy: string
  wide?: boolean
}

const OptionSelect = <F extends OptionFieldName>({ field, options, id, describedBy, wide }: OptionSelectProps<F>) => {
  const value = useSettings((state) => state[field])
  const update = useSettings((state) => state.update)

  const handleChange = (next: string) => {
    const option = options.find((candidate) => candidate.id === next)
    if (option) update({ [field]: option.id })
  }

  return (
    <Select value={value} onValueChange={handleChange}>
      <SelectTrigger id={id} aria-describedby={describedBy} className={cn('text-[13px]', wide ? 'w-72' : 'w-44')}>
        <SelectValue>{options.find((option) => option.id === value)?.label}</SelectValue>
      </SelectTrigger>
      <SelectContent position="popper" align="end">
        <SelectGroup>
          {options.map((option) => (
            <SelectItem key={option.id} value={option.id} className="text-[13px]">
              {option.hint ? (
                <span className="flex flex-col items-start gap-0.5">
                  <span>{option.label}</span>
                  <span className="text-xs text-muted-foreground">{option.hint}</span>
                </span>
              ) : (
                option.label
              )}
            </SelectItem>
          ))}
        </SelectGroup>
      </SelectContent>
    </Select>
  )
}
