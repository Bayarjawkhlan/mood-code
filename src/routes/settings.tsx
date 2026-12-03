import { createFileRoute } from '@tanstack/react-router'
import { CheckIcon } from 'lucide-react'

import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { ACCESS_OPTIONS, MODES, THEMES } from '@/features/settings/constants'
import { useSettings } from '@/features/settings/store'
import type { AgentKind } from '@/lib/ipc'
import { cn } from '@/lib/utils'

export const Route = createFileRoute('/settings')({ component: Page })

function Page() {
  const settings = useSettings()

  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto flex max-w-2xl flex-col gap-8 px-6 py-8">
        <h1 className="text-lg font-semibold">Settings</h1>

        <section className="flex flex-col gap-3">
          <h2 className="text-sm font-medium">Appearance</h2>
          <ToggleGroup
            type="single"
            variant="outline"
            value={settings.mode}
            onValueChange={(value) => {
              if (value) settings.update({ mode: value as (typeof MODES)[number] })
            }}
          >
            {MODES.map((mode) => (
              <ToggleGroupItem key={mode} value={mode} className="px-4 capitalize">
                {mode}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
          <div className="grid grid-cols-4 gap-2 sm:grid-cols-7">
            {THEMES.map((theme) => (
              <button
                key={theme.id}
                type="button"
                onClick={() => settings.update({ theme: theme.id })}
                className={cn(
                  'flex flex-col items-center gap-1.5 rounded-lg border p-2 text-[11px] hover:bg-accent',
                  settings.theme === theme.id && 'border-primary'
                )}
              >
                <span
                  className="flex size-6 items-center justify-center rounded-full text-white"
                  style={{ backgroundColor: theme.swatch }}
                >
                  {settings.theme === theme.id ? <CheckIcon className="size-3.5" /> : null}
                </span>
                {theme.label}
              </button>
            ))}
          </div>
        </section>

        <section className="flex flex-col gap-3">
          <h2 className="text-sm font-medium">Editor</h2>
          <div className="flex items-center justify-between">
            <Label htmlFor="font-size">Font size</Label>
            <Input
              id="font-size"
              type="number"
              min={10}
              max={24}
              value={settings.editorFontSize}
              onChange={(event) => settings.update({ editorFontSize: Number(event.target.value) || 13 })}
              className="h-8 w-20"
            />
          </div>
          <div className="flex items-center justify-between">
            <Label htmlFor="word-wrap">Word wrap</Label>
            <Switch
              id="word-wrap"
              checked={settings.editorWordWrap}
              onCheckedChange={(checked) => settings.update({ editorWordWrap: checked })}
            />
          </div>
        </section>

        <section className="flex flex-col gap-3">
          <h2 className="text-sm font-medium">Agents</h2>
          <div className="flex items-center justify-between">
            <Label>Default agent</Label>
            <ToggleGroup
              type="single"
              variant="outline"
              value={settings.defaultAgent}
              onValueChange={(value) => {
                if (value) settings.update({ defaultAgent: value as AgentKind })
              }}
            >
              <ToggleGroupItem value="claude" className="px-3">
                Claude
              </ToggleGroupItem>
              <ToggleGroupItem value="codex" className="px-3">
                Codex
              </ToggleGroupItem>
            </ToggleGroup>
          </div>
          <div className="flex flex-col gap-2">
            <Label>Access</Label>
            {ACCESS_OPTIONS.map((option) => (
              <button
                key={option.id}
                type="button"
                onClick={() => settings.update({ access: option.id })}
                className={cn(
                  'flex flex-col items-start rounded-lg border px-3 py-2 text-left hover:bg-accent',
                  settings.access === option.id && 'border-primary'
                )}
              >
                <span className="text-sm">{option.label}</span>
                <span className="text-xs text-muted-foreground">{option.description}</span>
              </button>
            ))}
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="claude-model">Claude model</Label>
              <Input
                id="claude-model"
                placeholder="CLI default"
                value={settings.claudeModel}
                onChange={(event) => settings.update({ claudeModel: event.target.value })}
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="codex-model">Codex model</Label>
              <Input
                id="codex-model"
                placeholder="CLI default"
                value={settings.codexModel}
                onChange={(event) => settings.update({ codexModel: event.target.value })}
              />
            </div>
          </div>
        </section>
      </div>
    </div>
  )
}
