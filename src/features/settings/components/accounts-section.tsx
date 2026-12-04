import { open } from '@tauri-apps/plugin-dialog'
import { PlusIcon } from 'lucide-react'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'

import { Button } from '@/components/ui/button'
import { PROVIDERS, USAGE_REFRESH_MS } from '@/features/models/constants'
import { useAccounts } from '@/features/models/store'
import { AgentLogo } from '@/features/sessions/components/agent-logo'
import { sessionChoice } from '@/features/sessions/utils'
import { useWorkspace } from '@/features/workspace/store'
import type { Account, AgentKind } from '@/lib/ipc'

import { AccountCard } from './account-card'

const TICK_MS = 30_000

export const AccountsSection = () => {
  const accounts = useAccounts((state) => state.accounts)
  const usage = useAccounts((state) => state.usage)
  const usageLoading = useAccounts((state) => state.usageLoading)
  const detect = useAccounts((state) => state.detect)
  const refreshUsage = useAccounts((state) => state.refreshUsage)
  const addFromFolder = useAccounts((state) => state.addFromFolder)
  const remove = useAccounts((state) => state.remove)
  const restore = useAccounts((state) => state.restore)

  const [now, setNow] = useState(Date.now)

  useEffect(() => {
    const refreshAll = () => {
      if (document.visibilityState !== 'visible') return
      for (const account of useAccounts.getState().accounts) void refreshUsage(account.id)
    }
    detect()
      .catch((error: unknown) => console.error('Could not detect accounts', error))
      .finally(refreshAll)
    const refreshTimer = window.setInterval(refreshAll, USAGE_REFRESH_MS)
    const tickTimer = window.setInterval(() => setNow(Date.now()), TICK_MS)
    return () => {
      window.clearInterval(refreshTimer)
      window.clearInterval(tickTimer)
    }
  }, [detect, refreshUsage])

  const handleAdd = async (provider: AgentKind, label: string) => {
    const dir = await open({ directory: true, title: `Choose a ${label} config folder` })
    if (typeof dir !== 'string') return
    try {
      const account = await addFromFolder(provider, dir)
      if (!account) return
      if (account.signedIn) {
        toast.success(`Added ${account.label}`)
        void refreshUsage(account.id)
      } else {
        toast(`Added ${account.label}`, { description: 'It is not signed in yet. Its card shows the command to run.' })
      }
    } catch (error) {
      toast.error('Could not add that folder', { description: String(error) })
    }
  }

  const handleRefresh = async (account: Account) => {
    if (!account.signedIn) await detect().catch((error: unknown) => console.error('Could not detect accounts', error))
    await refreshUsage(account.id)
  }

  const handleRemove = (account: Account) => {
    const users = useWorkspace.getState().sessions.filter((session) => sessionChoice(session).accountId === account.id).length
    if (users > 0) {
      toast.error(
        users === 1
          ? '1 session uses this account. Move or delete it first.'
          : `${users} sessions use this account. Move or delete them first.`
      )
      return
    }
    const removed = remove(account.id)
    if (!removed) return
    const handleUndo = () => {
      if (!restore(removed)) toast.error(`${account.label} is already in the list`)
    }
    toast(`Removed ${account.label}`, {
      className: 'pointer-events-auto',
      action: { label: 'Undo', onClick: handleUndo }
    })
  }

  return (
    <div className="flex flex-col gap-8">
      {PROVIDERS.map((provider) => {
        const own = accounts.filter((account) => account.provider === provider.id)
        return (
          <section key={provider.id} aria-label={provider.label} className="flex flex-col gap-3">
            <div className="flex items-center gap-2 px-1">
              <AgentLogo agent={provider.id} className="size-4" />
              <h3 className="flex-1 text-[13px] font-medium text-foreground">{provider.label}</h3>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => void handleAdd(provider.id, provider.label)}
                className="text-[13px] text-muted-foreground"
              >
                <PlusIcon data-icon="inline-start" />
                Add account…
              </Button>
            </div>
            {own.length === 0 ? (
              <p className="rounded-lg border border-dashed px-4 py-3 text-xs text-muted-foreground">
                No {provider.label} account found. Install the {provider.id} CLI and sign in, or add a config folder.
              </p>
            ) : (
              own.map((account) => (
                <AccountCard
                  key={account.id}
                  account={account}
                  usage={usage[account.id]}
                  isRefreshing={usageLoading[account.id] === true}
                  now={now}
                  onRefresh={() => void handleRefresh(account)}
                  onRemove={() => handleRemove(account)}
                />
              ))
            )}
          </section>
        )
      })}
    </div>
  )
}
