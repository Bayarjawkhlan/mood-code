import { plural } from '@lingui/core/macro'
import { useLingui } from '@lingui/react/macro'
import { useEffect, useRef } from 'react'
import type { KeyboardEvent, ReactNode } from 'react'
import { LightbulbIcon, WandSparklesIcon, WrenchIcon } from 'lucide-react'
import type { OfferedAction } from '../actions'
import { groupOfAction, isForAllTitle } from '../code-actions'
import { codeLabel } from '../protocol'
import { serverName } from '../utils'

type ActionMenuProps = {
  actions: ReadonlyArray<OfferedAction>
  onPick: (offered: OfferedAction, isForAll: boolean) => void
  onClose: () => void
}

type GroupProps = { label: string; children: ReactNode }

const Group = ({ label, children }: GroupProps) => (
  <div role='group' aria-label={label}>
    <p aria-hidden className='px-3 pt-1.5 pb-0.5 text-xs text-muted-foreground'>
      {label}
    </p>
    {children}
  </div>
)

export const ActionMenu = ({ actions, onPick, onClose }: ActionMenuProps) => {
  const { t } = useLingui()
  const listRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    // The tooltip is mounted into the editor only after this first render.
    const frame = requestAnimationFrame(() => listRef.current?.querySelector('button')?.focus())
    return () => cancelAnimationFrame(frame)
  }, [])

  const handleKeyDown = (event: KeyboardEvent) => {
    const buttons = [...(listRef.current?.querySelectorAll('button') ?? [])]
    const index = buttons.findIndex((button) => button === document.activeElement)
    const focusAt = (at: number) => {
      event.preventDefault()
      buttons[(at + buttons.length) % buttons.length]?.focus()
    }
    switch (event.key) {
      case 'Escape':
      case 'Tab':
        event.preventDefault()
        onClose()
        break
      case 'ArrowDown':
        focusAt(index + 1)
        break
      case 'ArrowUp':
        focusAt(index === -1 ? -1 : index - 1)
        break
      case 'Home':
        focusAt(0)
        break
      case 'End':
        focusAt(-1)
        break
    }
  }

  const fixes = actions.filter(({ action }) => groupOfAction(action) === 'fix')
  const ofMany = fixes.some(({ action }) => isForAllTitle(action.title))
    ? []
    : fixes.filter(({ action, alike }) => alike.length > 1 && (action.edit ?? action.data) !== undefined)
  const [first] = ofMany
  const count = first?.alike.length ?? 0
  const code = first?.alike[0] ? codeLabel(first.alike[0].sent) : ''
  const hasSeveral = new Set(actions.map(({ ready }) => ready.server)).size > 1

  const item = (offered: OfferedAction, icon: ReactNode, isForAll = false) => (
    <button
      key={`${offered.ready.server} ${offered.action.kind ?? ''} ${offered.action.title}`}
      type='button'
      role='menuitem'
      onClick={() => onPick(offered, isForAll)}
      className='flex w-full items-center gap-2 px-3 py-1 text-left text-[13px] outline-none hover:bg-accent hover:text-accent-foreground focus-visible:bg-accent focus-visible:text-accent-foreground'
    >
      {icon}
      <span title={offered.action.title} className='min-w-0 flex-1 truncate'>
        {offered.action.title}
      </span>
      {hasSeveral ? (
        <span className='shrink-0 text-xs text-muted-foreground'>{serverName(offered.ready.server)}</span>
      ) : null}
    </button>
  )

  const iconClass = 'size-3.5 shrink-0 text-muted-foreground'
  const refactors = actions.filter(({ action }) => groupOfAction(action) === 'refactor')
  const sources = actions.filter(({ action }) => groupOfAction(action) === 'source')
  const alikeLabel = plural(count, {
    one: `The # problem like this (${code})`,
    other: `All # problems like this (${code})`
  })
  return (
    <div
      ref={listRef}
      role='menu'
      aria-label={t`Quick fixes`}
      onKeyDown={handleKeyDown}
      className='flex max-h-80 max-w-[min(32rem,80vw)] min-w-64 flex-col overflow-y-auto pb-1'
    >
      {fixes.length > 0 ? (
        <Group label={t`Quick fixes`}>
          {fixes.map((offered) => item(offered, <LightbulbIcon className={iconClass} />))}
        </Group>
      ) : null}
      {ofMany.length > 0 ? (
        <Group label={alikeLabel}>
          {ofMany.map((offered) => item(offered, <LightbulbIcon className={iconClass} />, true))}
        </Group>
      ) : null}
      {refactors.length > 0 ? (
        <Group label={t`Rewrite`}>
          {refactors.map((offered) => item(offered, <WrenchIcon className={iconClass} />))}
        </Group>
      ) : null}
      {sources.length > 0 ? (
        <Group label={t`Whole file`}>
          {sources.map((offered) => item(offered, <WandSparklesIcon className={iconClass} />))}
        </Group>
      ) : null}
    </div>
  )
}
