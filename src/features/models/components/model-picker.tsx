import { ChevronDownIcon, ZapIcon } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'

import { Button } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { AgentLogo } from '@/features/sessions/components/agent-logo'
import { useSettings } from '@/features/settings/store'
import type { Account, AgentKind } from '@/lib/ipc'
import { cn } from '@/lib/utils'

import { MODEL_SHORTCUT_COUNT } from '../constants'
import { useAccounts } from '../store'
import type { ModelChoice, PickerRow, PickerTab } from '../types'
import { choiceForModel, choiceLabel, fastBlocker, favoriteAccountIds, pickerRows } from '../utils'
import { PickerEfforts } from './picker-efforts'
import { PickerFooter } from './picker-footer'
import { PickerModels } from './picker-models'
import { PickerRail } from './picker-rail'

type ModelPickerProps = {
  value: ModelChoice | null
  onChange: (choice: ModelChoice) => void
  sessionProvider?: AgentKind
  onStartNewSession?: (choice: ModelChoice) => void
  disabled?: boolean
  className?: string
}

export const ModelPicker = ({
  value,
  onChange,
  sessionProvider,
  onStartNewSession,
  disabled,
  className
}: ModelPickerProps) => {
  const accounts = useAccounts((state) => state.accounts)
  const catalogs = useAccounts((state) => state.catalogs)
  const catalogLoads = useAccounts((state) => state.catalogLoads)
  const favorites = useAccounts((state) => state.favorites)
  const lastChoice = useAccounts((state) => state.lastChoice)
  const loadCatalog = useAccounts((state) => state.loadCatalog)
  const toggleFavorite = useAccounts((state) => state.toggleFavorite)
  const setLastChoice = useAccounts((state) => state.setLastChoice)
  const detect = useAccounts((state) => state.detect)
  const defaultAgent = useSettings((state) => state.defaultAgent)
  const defaultAccess = useSettings((state) => state.access)

  const searchRef = useRef<HTMLInputElement>(null)
  const [isOpen, setIsOpen] = useState(false)
  const [tab, setTab] = useState<PickerTab>({ kind: 'favorites' })

  const provider = sessionProvider ?? defaultAgent
  const isUsable = (choice: ModelChoice | null) => {
    const account = accounts.find((entry) => entry.id === choice?.accountId)
    return account !== undefined && account.provider === provider
  }
  const fallbackAccount =
    accounts.find((account) => account.provider === provider && account.configDir === null) ??
    accounts.find((account) => account.provider === provider)
  const current: ModelChoice | null =
    value ??
    (isUsable(lastChoice) ? lastChoice : null) ??
    (fallbackAccount
      ? { accountId: fallbackAccount.id, model: null, effort: null, fast: false, ultracode: false, access: defaultAccess }
      : null)
  const currentAccount = accounts.find((account) => account.id === current?.accountId)
  const tabAccountId = tab.kind === 'account' ? tab.accountId : null

  useEffect(() => {
    if (!isOpen) return
    const wanted = tabAccountId ? [tabAccountId] : favoriteAccountIds(favorites, accounts)
    if (currentAccount) wanted.push(currentAccount.id)
    for (const id of new Set(wanted)) {
      if (accounts.find((account) => account.id === id)?.signedIn) void loadCatalog(id)
    }
  }, [isOpen, tabAccountId, currentAccount, favorites, accounts, loadCatalog])

  const commit = (choice: ModelChoice) => {
    setLastChoice(choice)
    onChange(choice)
  }

  const handleOpenChange = (next: boolean) => {
    if (next) setTab(current ? { kind: 'account', accountId: current.accountId } : { kind: 'favorites' })
    setIsOpen(next)
  }

  const handlePick = (row: PickerRow) => {
    if (!current) return
    const choice = choiceForModel(current, row.account, row.model, catalogs[row.account.id])
    if (row.needsNewSession) {
      if (!onStartNewSession) return
      onStartNewSession(choice)
      setIsOpen(false)
      return
    }
    commit(choice)
  }

  const handleRetry = async (account: Account) => {
    await detect().catch((error: unknown) => console.error('Could not detect accounts', error))
    await loadCatalog(account.id, { force: true })
  }

  const handleKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (!event.metaKey || event.altKey || event.ctrlKey || !/^[1-9]$/.test(event.key)) return
    const index = Number(event.key) - 1
    const row = pickerRows(tab, accounts, catalogs, favorites, sessionProvider)[index]
    if (!row || index >= MODEL_SHORTCUT_COUNT) return
    event.preventDefault()
    handlePick(row)
  }

  const rows = pickerRows(tab, accounts, catalogs, favorites, sessionProvider)
  const tabAccount = accounts.find((account) => account.id === tabAccountId)
  const currentCatalog = currentAccount ? catalogs[currentAccount.id] : undefined
  const currentModel = currentCatalog?.models.find((model) => model.id === current?.model)
  const isDefaultModel = current?.model === null
  const blocker = fastBlocker(currentModel, currentCatalog, isDefaultModel)

  return (
    <Popover open={isOpen} onOpenChange={handleOpenChange}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          disabled={disabled}
          aria-label={`Model: ${choiceLabel(current, currentCatalog?.models)}`}
          className={cn('h-7 gap-1.5 rounded-full px-2.5 text-[13px] font-normal text-muted-foreground', className)}
        >
          {currentAccount ? <AgentLogo agent={currentAccount.provider} /> : null}
          <span className="truncate text-foreground">{choiceLabel(current, currentCatalog?.models)}</span>
          {current?.fast ? <ZapIcon className="size-3 text-foreground" aria-label="Fast" /> : null}
          <ChevronDownIcon className="size-3 opacity-60" />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        side="top"
        align="end"
        sideOffset={8}
        onOpenAutoFocus={(event) => {
          event.preventDefault()
          searchRef.current?.focus()
        }}
        onKeyDown={handleKeyDown}
        className="w-[640px] max-w-[calc(100vw-2rem)] gap-0 overflow-hidden p-0 text-[13px]"
      >
        {accounts.length === 0 || !current ? (
          <div className="flex flex-col gap-1 px-4 py-6">
            <span className="text-foreground">No Claude or Codex account found.</span>
            <span className="text-muted-foreground">
              Sign in with `claude` or `codex` in a terminal, or add an account in Settings → Accounts & usage.
            </span>
          </div>
        ) : (
          <>
            <div className="grid h-[320px] grid-cols-[52px_minmax(0,1fr)_208px]">
              <PickerRail tab={tab} accounts={accounts} sessionProvider={sessionProvider} onTabChange={setTab} />
              <PickerModels
                tab={tab}
                tabAccount={tabAccount}
                rows={rows}
                isCatalogLoaded={tabAccount ? catalogs[tabAccount.id] !== undefined : true}
                catalogLoad={tabAccount ? catalogLoads[tabAccount.id] : undefined}
                current={current}
                favorites={favorites}
                canStartNewSession={onStartNewSession !== undefined}
                searchRef={searchRef}
                onPick={handlePick}
                onToggleFavorite={(row) => toggleFavorite(row.account.id, row.model.id)}
                onRetry={(account) => void handleRetry(account)}
              />
              <PickerEfforts
                model={currentModel}
                isDefaultModel={isDefaultModel}
                effort={current.effort}
                onEffortChange={(effort) => commit({ ...current, effort })}
              />
            </div>
            <PickerFooter
              fast={current.fast}
              fastBlocker={blocker}
              showUltracode={currentAccount?.provider === 'claude'}
              ultracode={current.ultracode}
              access={current.access}
              onFastChange={(fast) => commit({ ...current, fast })}
              onUltracodeChange={(ultracode) => commit({ ...current, ultracode })}
              onAccessChange={(access) => commit({ ...current, access })}
            />
          </>
        )}
      </PopoverContent>
    </Popover>
  )
}
