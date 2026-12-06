import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import type { Access, AgentKind } from '@/lib/ipc'

import { ACCESS_OPTIONS, AGENT_OPTIONS, COMMIT_AGENT_OPTIONS, FONT_SIZES } from '../constants'
import { useSettings } from '../store'
import type { CommitAgent, SettingsField } from '../types'
import { voiceLanguageOptions } from '../utils'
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
    case 'notifySystem':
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
