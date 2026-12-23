import { Trans, useLingui } from '@lingui/react/macro'
import { useId } from 'react'
import type { ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Slider } from '@/components/ui/slider'
import { Switch } from '@/components/ui/switch'
import { cn } from '@/lib/utils'
import { EyeIcon, EyeOffIcon } from 'lucide-react'
import { GRAPH_DEFAULTS, GRAPH_RANGES } from '../constants'
import { useMemory } from '../store'
import type { FolderId, VaultView } from '../types'
import { graphFolderName } from '../utils'

type GraphSettingsPanelProps = { vault: VaultView; swatches: ReadonlyMap<FolderId, string> }

// Safari does not focus a clicked button, so without this Escape would not reach the panel.
const focusPanel = (panel: HTMLElement | null) => panel?.focus()

export const GraphSettingsPanel = ({ vault, swatches }: GraphSettingsPanelProps) => {
  const { t } = useLingui()
  const settings = useMemory((state) => state.graph)
  const updateGraph = useMemory((state) => state.updateGraph)

  const counts = new Map<FolderId, number>()
  for (const note of vault.graph.notes) {
    if (!note.isIndex) counts.set(note.folder, (counts.get(note.folder) ?? 0) + 1)
  }
  const folders = [...counts]
    .map(([id, count]) => ({ id, count, name: graphFolderName(id, vault) }))
    .sort((a, b) => a.name.localeCompare(b.name))

  const toggleFolder = (id: FolderId) => {
    const { hiddenFolders } = settings
    updateGraph({
      hiddenFolders: hiddenFolders.includes(id) ? hiddenFolders.filter((other) => other !== id) : [...hiddenFolders, id]
    })
  }

  return (
    <section
      ref={focusPanel}
      tabIndex={-1}
      aria-label={t`Graph settings`}
      className='flex max-h-144 min-h-0 w-64 flex-col gap-4 overflow-y-auto rounded-md border border-line bg-popover p-3 text-popover-foreground shadow-md outline-none'
    >
      <Group title={<Trans>Show</Trans>}>
        <Input
          aria-label={t`Show only notes matching`}
          placeholder={t`Words, or #tag`}
          value={settings.search}
          onChange={(event) => updateGraph({ search: event.target.value })}
          spellCheck={false}
          autoComplete='off'
          className='h-7 md:text-[13px]'
        />
        <Toggle label={<Trans>Related notes</Trans>} value='related' />
        <Toggle label={<Trans>Notes with no lines</Trans>} value='orphans' />
        <Toggle label={<Trans>Tags</Trans>} value='tags' />
        <Toggle label={<Trans>Missing notes</Trans>} value='missing' />
        <Toggle label={<Trans>Index files</Trans>} value='indexes' />
      </Group>
      <Group title={<Trans>Folders</Trans>}>
        <ul className='-mx-1 flex flex-col'>
          {folders.map(({ id, name, count }) => {
            const isHidden = settings.hiddenFolders.includes(id)
            const Icon = isHidden ? EyeOffIcon : EyeIcon
            return (
              <li key={id}>
                <button
                  type='button'
                  aria-pressed={!isHidden}
                  aria-label={t`Show ${name}`}
                  onClick={() => toggleFolder(id)}
                  className={cn(
                    'flex h-6.5 w-full items-center gap-2 rounded-sm px-1 text-left text-[13px] hover:bg-raise',
                    isHidden && 'text-muted-foreground'
                  )}
                >
                  <span
                    style={{ backgroundColor: swatches.get(id) }}
                    className={cn('size-2 shrink-0 rounded-full', isHidden && 'opacity-30')}
                  />
                  <span className='min-w-0 flex-1 truncate'>{name}</span>
                  <span className='font-mono text-[11px] text-muted-foreground tabular-nums'>{count}</span>
                  <Icon className='size-3.5 shrink-0 text-muted-foreground' />
                </button>
              </li>
            )
          })}
        </ul>
      </Group>
      <Group title={<Trans>Look</Trans>}>
        <Range label={<Trans>Text size</Trans>} value='textSize' />
        <Range label={<Trans>Dot size</Trans>} value='dotSize' />
        <Range label={<Trans>Line thickness</Trans>} value='lineSize' />
      </Group>
      <Group title={<Trans>Forces</Trans>}>
        <Range label={<Trans>Center</Trans>} value='centre' />
        <Range label={<Trans>Push apart</Trans>} value='push' />
        <Range label={<Trans>Link pull</Trans>} value='pull' />
        <Range label={<Trans>Link length</Trans>} value='length' />
      </Group>
      <Button variant='outline' size='sm' onClick={() => updateGraph(GRAPH_DEFAULTS)}>
        <Trans>Reset</Trans>
      </Button>
    </section>
  )
}

const Group = ({ title, children }: { title: ReactNode; children: ReactNode }) => (
  <div className='flex flex-col gap-2'>
    <h3 className='label'>{title}</h3>
    {children}
  </div>
)

type ToggleProps = { label: ReactNode; value: 'related' | 'orphans' | 'tags' | 'missing' | 'indexes' }

const Toggle = ({ label, value }: ToggleProps) => {
  const id = useId()
  const isOn = useMemory((state) => state.graph[value])
  const updateGraph = useMemory((state) => state.updateGraph)

  return (
    <div className='flex items-center justify-between gap-2 text-[13px]'>
      <label htmlFor={id}>{label}</label>
      <Switch id={id} size='sm' checked={isOn} onCheckedChange={(checked) => updateGraph({ [value]: checked })} />
    </div>
  )
}

const Range = ({ label, value }: { label: ReactNode; value: keyof typeof GRAPH_RANGES }) => {
  const id = useId()
  const current = useMemory((state) => state.graph[value])
  const updateGraph = useMemory((state) => state.updateGraph)

  const { min, max, step } = GRAPH_RANGES[value]
  return (
    <div className='grid grid-cols-[6.5rem_1fr] items-center gap-2 text-[13px]'>
      <span id={id} className='truncate'>
        {label}
      </span>
      <Slider
        aria-labelledby={id}
        min={min}
        max={max}
        step={step}
        value={[current]}
        onValueChange={([next]) => {
          if (next !== undefined) updateGraph({ [value]: next })
        }}
      />
    </div>
  )
}
