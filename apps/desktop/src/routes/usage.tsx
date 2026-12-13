import { Trans } from '@lingui/react/macro'
import { useEffect } from 'react'
import { createFileRoute } from '@tanstack/react-router'
import { Button } from '@/components/ui/button'
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from '@/components/ui/empty'
import { DashboardSkeleton } from '@/features/usage/components/dashboard-skeleton'
import { LimitsView } from '@/features/usage/components/limits-view'
import { SpendView } from '@/features/usage/components/spend-view'
import { UsageHeader } from '@/features/usage/components/usage-header'
import { useUsageDashboard } from '@/features/usage/store'
import { changeProvider, changeRange, loadDashboard } from '@/features/usage/utils'
import { cn } from '@/lib/utils'

export const Route = createFileRoute('/usage')({ component: Page })

function Page() {
  const range = useUsageDashboard((state) => state.range)
  const provider = useUsageDashboard((state) => state.provider)
  const mode = useUsageDashboard((state) => state.mode)
  const setMode = useUsageDashboard((state) => state.setMode)
  const load = useUsageDashboard((state) => state.load)
  const isRefreshing = useUsageDashboard((state) => state.isRefreshing)

  useEffect(() => {
    void loadDashboard(true)
  }, [])

  const providers = load.type === 'ready' ? load.dashboard.providers : []
  const spendMode = mode === 'limits' ? null : mode
  return (
    <div className='flex h-full min-w-0 flex-col bg-background text-[13px]'>
      <UsageHeader
        provider={provider}
        providers={providers}
        range={range}
        mode={mode}
        isRefreshing={isRefreshing}
        canRefresh={spendMode !== null && load.type !== 'loading'}
        onProvider={changeProvider}
        onRange={changeRange}
        onMode={setMode}
        onRefresh={() => void loadDashboard(true)}
      />
      <div className='min-h-0 flex-1 overflow-y-auto'>
        <div className={cn('flex max-w-6xl flex-col gap-6 px-8 py-6', isRefreshing && 'opacity-70')}>
          {spendMode === null ? (
            <LimitsView />
          ) : load.type === 'loading' ? (
            <DashboardSkeleton />
          ) : load.type === 'error' ? (
            <Empty className='py-16'>
              <EmptyHeader>
                <EmptyTitle className='text-[13px]'>
                  <Trans>Could not read the usage logs</Trans>
                </EmptyTitle>
                <EmptyDescription className='text-xs'>{load.message}</EmptyDescription>
              </EmptyHeader>
              <Button variant='outline' size='sm' onClick={() => void loadDashboard(true)}>
                <Trans>Try again</Trans>
              </Button>
            </Empty>
          ) : load.dashboard.providers.length === 0 ? (
            <Empty className='py-16'>
              <EmptyHeader>
                <EmptyTitle className='text-[13px]'>
                  <Trans>No usage found</Trans>
                </EmptyTitle>
                <EmptyDescription className='text-xs'>
                  <Trans>
                    Claude Code, Codex, OpenCode and Gemini CLI write their token counts to log files on this Mac. None
                    has written any in the last 90 days.
                  </Trans>
                </EmptyDescription>
              </EmptyHeader>
            </Empty>
          ) : (
            <SpendView dashboard={load.dashboard} mode={spendMode} />
          )}
        </div>
      </div>
    </div>
  )
}
