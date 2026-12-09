import { useLingui } from '@lingui/react/macro'
import { createFileRoute } from '@tanstack/react-router'
import { ComingSoonPage } from '@/features/shell/components/coming-soon-page'
import { PuzzleIcon } from 'lucide-react'

export const Route = createFileRoute('/plugins')({ component: Page })

function Page() {
  const { t } = useLingui()

  return (
    <ComingSoonPage
      title={t`Plugins`}
      icon={PuzzleIcon}
      description={t`Install and remove language plugins and agent plugins here.`}
    />
  )
}
